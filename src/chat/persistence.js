export function buildChatMessageRows({ userId, conversationId, userContent, assistantContent, model }) {
  const shared = { user_id: userId, conversation_id: conversationId };
  return [
    { ...shared, role: "user", content: userContent, model: null },
    { ...shared, role: "assistant", content: assistantContent, model }
  ];
}
