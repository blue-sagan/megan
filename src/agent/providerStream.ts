function parseEventBlock(block) {
  let event = "message";
  const data = [];
  for (const line of String(block || "").replace(/\r/g, "").split("\n")) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) event = line.slice(6).trim() || "message";
    else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
  }
  if (!data.length) return null;
  return { event, data: data.join("\n") };
}

async function consumeSse(response, onEvent, signal) {
  if (!response.body || typeof response.body.getReader !== "function") {
    throw new Error("The provider did not return a readable streaming response.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const dispatch = (block) => {
    const event = parseEventBlock(block);
    if (!event) return;
    if (event.data === "[DONE]") return;
    let payload;
    try { payload = JSON.parse(event.data); }
    catch { throw new Error("The provider returned an invalid SSE event."); }
    onEvent(event.event, payload);
  };

  let abortHandler = null;
  const abortPromise = signal ? new Promise((_, reject) => {
    abortHandler = () => {
      const reason = signal.reason || new DOMException("Aborted", "AbortError");
      reject(reason);
      Promise.resolve(reader.cancel(reason)).catch(() => {});
    };
    if (signal.aborted) abortHandler();
    else signal.addEventListener("abort", abortHandler, { once: true });
  }) : null;

  try {
    while (true) {
      if (signal?.aborted) throw signal.reason || new DOMException("Aborted", "AbortError");
      const readPromise = reader.read();
      const result = abortPromise ? await Promise.race([readPromise, abortPromise]) : await readPromise;
      const { value, done } = result;
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || "";
      for (const block of blocks) dispatch(block);
    }
    buffer += decoder.decode();
    if (buffer.trim()) dispatch(buffer);
  } finally {
    if (abortHandler) signal?.removeEventListener("abort", abortHandler);
    try { reader.releaseLock(); } catch {}
  }
}

export async function consumeProviderStream(response, options = {}) {
  const protocol = options.protocol === "anthropic" ? "anthropic" : "openai";
  const onToken = typeof options.onToken === "function" ? options.onToken : () => {};
  const signal = options.signal;
  const contentType = String(response.headers?.get?.("content-type") || "").toLowerCase();

  if (!contentType.includes("text/event-stream")) {
    let payload;
    try { payload = await response.json(); }
    catch { throw new Error("The provider returned an unreadable model response."); }
    const content = protocol === "anthropic"
      ? (Array.isArray(payload.content) ? payload.content.filter(item => item?.type === "text").map(item => item.text || "").join("\n") : "")
      : (typeof payload.choices?.[0]?.message?.content === "string" ? payload.choices[0].message.content : "");
    if (content) onToken(content);
    return payload;
  }

  if (protocol === "anthropic") {
    const blocks = new Map();
    const usage = {};
    let messageError = null;
    await consumeSse(response, (event, payload) => {
      if (event === "error" || payload.type === "error") {
        messageError = String(payload.error?.message || payload.message || "Anthropic returned a stream error.");
        return;
      }
      if (payload.type === "message_start") {
        usage.input_tokens = Number(payload.message?.usage?.input_tokens) || 0;
      } else if (payload.type === "content_block_start") {
        const index = Number(payload.index) || 0;
        const block = payload.content_block || {};
        if (block.type === "text") blocks.set(index, { type: "text", text: String(block.text || "") });
        else if (block.type === "tool_use") blocks.set(index, {
          type: "tool_use", id: String(block.id || ""), name: String(block.name || ""),
          input: block.input && typeof block.input === "object" ? block.input : {}, _partial: ""
        });
      } else if (payload.type === "content_block_delta") {
        const index = Number(payload.index) || 0;
        const block = blocks.get(index);
        const delta = payload.delta || {};
        if (delta.type === "text_delta" && block?.type === "text") {
          const text = String(delta.text || "");
          block.text += text;
          if (text) onToken(text);
        } else if (delta.type === "input_json_delta" && block?.type === "tool_use") {
          block._partial += String(delta.partial_json || "");
        }
      } else if (payload.type === "message_delta") {
        usage.output_tokens = Number(payload.usage?.output_tokens) || usage.output_tokens || 0;
      }
    }, signal);
    if (messageError) throw new Error(messageError);
    const content = [...blocks.entries()].sort((a,b)=>a[0]-b[0]).map(([,block]) => {
      if (block.type === "tool_use") {
        if (block._partial.trim()) {
          try { block.input = JSON.parse(block._partial); }
          catch { throw new Error("Anthropic returned incomplete tool-call JSON."); }
        }
        delete block._partial;
      }
      return block;
    });
    return { content, usage };
  }

  let text = "";
  let finishReason = null;
  const toolCalls = new Map();
  const usage = {};
  let streamError = null;
  await consumeSse(response, (event, payload) => {
    if (event === "error" || payload.error) {
      streamError = String(payload.error?.message || payload.message || "The model provider returned a stream error.");
      return;
    }
    if (payload.usage) {
      usage.prompt_tokens = Number(payload.usage.prompt_tokens) || usage.prompt_tokens || 0;
      usage.completion_tokens = Number(payload.usage.completion_tokens) || usage.completion_tokens || 0;
    }
    const choice = payload.choices?.[0];
    if (!choice) return;
    const delta = choice.delta || {};
    if (typeof delta.content === "string" && delta.content) {
      text += delta.content;
      onToken(delta.content);
    }
    for (const toolDelta of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
      const index = Number(toolDelta.index) || 0;
      const current = toolCalls.get(index) || { id: "", type: "function", function: { name: "", arguments: "" } };
      if (toolDelta.id) current.id = String(toolDelta.id);
      if (toolDelta.function?.name) current.function.name += String(toolDelta.function.name);
      if (toolDelta.function?.arguments) current.function.arguments += String(toolDelta.function.arguments);
      toolCalls.set(index, current);
    }
    if (choice.finish_reason) finishReason = choice.finish_reason;
  }, signal);
  if (streamError) throw new Error(streamError);
  return {
    choices: [{
      message: {
        role: "assistant",
        content: text,
        ...(toolCalls.size ? { tool_calls: [...toolCalls.entries()].sort((a,b)=>a[0]-b[0]).map(([,call])=>call) } : {})
      },
      finish_reason: finishReason
    }],
    usage
  };
}
