import { listWorkspaceFiles, readWorkspaceFile, validateWorkspaceToolRequest } from "./workspace-tools.js";

export const WORKSPACE_FUNCTION_TOOLS = Object.freeze([
  {
    name: "list_workspace_files",
    description: "List files in the current signed-in user's private Megan workspace. This is read-only. Use when the user asks what files they have or asks to find a workspace file.",
    parameters: {
      type: "object",
      properties: { limit: { type: "integer", minimum: 1, maximum: 50 } },
      required: []
    }
  },
  {
    name: "read_workspace_file",
    description: "Read a text file from the current signed-in user's private Megan workspace. Only use a path returned by list_workspace_files or explicitly supplied by the user.",
    parameters: {
      type: "object",
      properties: { path: { type: "string", minLength: 1, maxLength: 300 } },
      required: ["path"]
    }
  },
  {
    name: "create_workspace_file",
    description: "Prepare a text file create or replacement request. This creates a pending approval item; it does not write the file. The user must approve and separately execute it.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", minLength: 1, maxLength: 300 },
        content: { type: "string", minLength: 1, maxLength: 50000 },
        contentType: { type: "string", enum: ["text/plain", "text/markdown", "text/csv", "application/json", "application/xml", "application/javascript"] },
        overwrite: { type: "boolean" }
      },
      required: ["path", "content"]
    }
  },
  {
    name: "apply_workspace_patch",
    description: "Prepare an exact-match text patch for a workspace file. This creates a pending approval item; it does not change the file. The user must approve and separately execute it.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", minLength: 1, maxLength: 300 },
        oldText: { type: "string", minLength: 1, maxLength: 10000 },
        newText: { type: "string", maxLength: 10000 }
      },
      required: ["path", "oldText", "newText"]
    }
  },
  {
    name: "generate_image",
    description: "Prepare an image generation request from a text prompt. This creates a pending approval item; image generation does not happen until the user approves and separately executes the action.",
    parameters: {
      type: "object",
      properties: { prompt: { type: "string", minLength: 5, maxLength: 2048 } },
      required: ["prompt"]
    }
  }
]);

export function shouldUseWorkspaceFunctionCalling(message) {
  if (typeof message !== "string") return false;
  return /(?:\b(?:list|read|open|find|search|upload|download)\b.{0,80}\b(?:files?|folders?|documents?|workspace)\b|\b(?:read|open|show|view|summari[sz]e|inspect)\b.{0,100}\b[a-z0-9._-]+(?:\/[a-z0-9._-]+)*\.(?:txt|md|csv|json|xml|js|ts|py|html|css)\b|\b(?:my|the|workspace|project)\s+(?:files?|folders?|documents?|storage)\b|\b(?:create|write|save|edit|update|patch)\b.{0,80}\b(?:files?|documents?|workspace)\b|\b(?:generate|create|make)\b.{0,60}\b(?:images?|pictures?|illustrations?|logos?)\b|\b(?:view|describe|analy[sz]e)\b.{0,60}\b(?:images?|pictures?|photos?)\b)/i.test(message);
}

function parseArguments(value) {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return null; }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

export function normalizeWorkspaceFunctionCalls(response) {
  const calls = Array.isArray(response?.tool_calls)
    ? response.tool_calls
    : Array.isArray(response?.choices?.[0]?.message?.tool_calls)
      ? response.choices[0].message.tool_calls
      : [];
  return calls.map(call => {
    const fn = call?.function && typeof call.function === "object" ? call.function : call;
    return {
      name: typeof fn?.name === "string" ? fn.name : "",
      arguments: parseArguments(fn?.arguments)
    };
  }).filter(call => call.name && call.arguments);
}

function actionSummary(name, args) {
  if (name === "create_workspace_file") return (args.overwrite ? "Replace workspace file: " : "Create workspace file: ") + args.path;
  if (name === "apply_workspace_patch") return "Patch workspace file: " + args.path;
  return "Generate workspace image";
}

function actionDetails(name, args) {
  if (name === "create_workspace_file") {
    return "Megan prepared a file change for your approval. Review the exact content before execution.";
  }
  if (name === "apply_workspace_patch") {
    return "Megan prepared an exact-match file patch for your approval. The old text must occur exactly once.";
  }
  return "Megan prepared an image generation request. It uses Cloudflare Workers AI and consumes metered AI usage.";
}

export async function runWorkspaceFunctionCalls({
  ai, model, messages, userMessage, files, ownerId, createAction
} = {}) {
  if (!shouldUseWorkspaceFunctionCalling(userMessage)) return { attempted: false, results: [] };
  if (!ai || typeof ai.run !== "function" || typeof model !== "string" || !model) {
    return { attempted: false, results: [], unavailable: true };
  }

  const response = await ai.run(model, {
    messages,
    tools: WORKSPACE_FUNCTION_TOOLS,
    tool_choice: "auto",
    parallel_tool_calls: false,
    max_tokens: 700,
    temperature: 0
  });
  const calls = normalizeWorkspaceFunctionCalls(response).slice(0, 3);
  if (!calls.length) return { attempted: true, results: [], toolCallMade: false };

  const results = [];
  for (const call of calls) {
    try {
      if (call.name === "list_workspace_files") {
        const limit = Number.isInteger(call.arguments.limit) ? Math.max(1, Math.min(50, call.arguments.limit)) : 50;
        const value = await listWorkspaceFiles({ files, ownerId, limit });
        results.push({ tool: call.name, ok: true, value });
        continue;
      }
      if (call.name === "read_workspace_file") {
        const requestedPath = typeof call.arguments.path === "string" ? call.arguments.path : "";
        if (!requestedPath || !userMessage.toLowerCase().includes(requestedPath.toLowerCase())) {
          throw Object.assign(new Error("For privacy, Megan can only open a workspace file when you provide its exact path in your message."), { status: 403 });
        }
        const value = await readWorkspaceFile({ files, ownerId, path: requestedPath });
        results.push({
          tool: call.name,
          ok: true,
          value: { path: value.path, content: value.content.slice(0, 12000), truncated: value.content.length > 12000 }
        });
        continue;
      }

      if (typeof createAction !== "function") throw Object.assign(new Error("Approval actions are unavailable."), { status: 503 });
      let tool;
      let args;
      if (call.name === "create_workspace_file") {
        args = validateWorkspaceToolRequest("file_access", {
          operation: "write",
          path: call.arguments.path,
          content: call.arguments.content,
          contentType: call.arguments.contentType || "text/plain",
          overwrite: call.arguments.overwrite === true
        });
        tool = "file_access";
      } else if (call.name === "apply_workspace_patch") {
        args = validateWorkspaceToolRequest("apply_patch", call.arguments);
        tool = "apply_patch";
      } else if (call.name === "generate_image") {
        args = validateWorkspaceToolRequest("image_generation", call.arguments);
        tool = "image_generation";
      } else {
        results.push({ tool: call.name, ok: false, error: "This tool is not allowlisted." });
        continue;
      }

      const action = await createAction({
        kind: "agent_tool_execution",
        summary: actionSummary(call.name, call.arguments),
        details: actionDetails(call.name, call.arguments),
        payload: { tool, arguments: args }
      });
      results.push({
        tool: call.name,
        ok: true,
        value: {
          status: "pending_approval",
          action_id: action.id,
          summary: action.summary || actionSummary(call.name, call.arguments)
        }
      });
    } catch (error) {
      results.push({
        tool: call.name,
        ok: false,
        error: error instanceof Error ? error.message.slice(0, 300) : "Workspace tool failed."
      });
    }
  }

  return { attempted: true, results, toolCallMade: true };
}
