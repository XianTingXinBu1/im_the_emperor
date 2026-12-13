import { SettingsScreen } from '../../../settings/screen';

export const metadata = { title: 'LLM 服务配置 · 皇帝模拟器' };

export default function ChatLlmSettingsPage() {
  return <SettingsScreen fromChat category="llm" />;
}
