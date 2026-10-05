export type AskSource = {
  id: string;
  title: string;
  detail: string;
  type: "document" | "audio" | "photo";
  excerpt: string;
  url?: string;
};

export type AskMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  sources?: AskSource[];
  error?: boolean;
};

export type AskConversation = {
  id: string;
  title: string;
  dateGroup: "Today" | "Yesterday" | "Previous 7 Days" | "Older";
  updatedAt: string;
  createdAt: string;
  context: string;
  messages: AskMessage[];
};

import { conversationApi } from "@/lib/api";

export const conversationService = {
  async list(familyId: string, familyName: string) {
    const conversations = await conversationApi.list(familyId);
    return conversations.map((conversation) => ({ ...conversation, context: familyName, dateGroup: dateGroup(conversation.updatedAt) })) as AskConversation[];
  },
  async update(conversation: AskConversation, familyId: string) {
    return conversationApi.save(familyId, conversation);
  },
  async rename(conversation: AskConversation, title: string, familyId: string, familyName: string) {
    await conversationApi.save(familyId, { ...conversation, title });
    return this.list(familyId, familyName);
  },
  async delete(id: string, familyId: string, familyName: string) {
    await conversationApi.delete(id, familyId);
    return this.list(familyId, familyName);
  },
};

function dateGroup(value: string): AskConversation["dateGroup"] {
  const days = Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return days <= 7 ? "Previous 7 Days" : "Older";
}
