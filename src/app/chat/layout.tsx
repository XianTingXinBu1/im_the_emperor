import { Suspense, type ReactNode } from 'react';
import { ChatConversation } from './conversation';

export default function ChatLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense>
      <ChatConversation />
      {children}
    </Suspense>
  );
}
