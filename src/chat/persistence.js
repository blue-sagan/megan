export function buildChatMessageRows({ userId, conversationId, userContent, assistantContent, model }) {
  return [
    {
      user_id: userId,
      conversation_id: conversationId,
      role: "user",
      content: userContent
    },
    {
      user_id: userId,
      conversation_id: conversationId,
      role: "assistant",
      content: assistantContent,
      model
    }
  ];
}
