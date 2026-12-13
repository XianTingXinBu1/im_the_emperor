import type { ReactNode } from 'react';
import { ChatConversation } from './conversation';

export default function ChatLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <ChatConversation />
      {children}
    </>
  );
}
