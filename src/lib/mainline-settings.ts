import { maxMessageLength } from './llm';

export type Perspective = 'first' | 'second' | 'third';
export type ControlMode = 'subjective' | 'objective';
export type InterruptionMode = 'none' | 'retell';

export type MainlineSettings = {
  countryName: string;
  userName: string;
  perspective: Perspective;
  controlMode: ControlMode;
  interruption: InterruptionMode;
  minLength: number | null;
  nsfw: boolean;
};

export const defaultMainlineSettings: MainlineSettings = {
  countryName: '',
  userName: '',
  perspective: 'second',
  controlMode: 'subjective',
  interruption: 'none',
  minLength: null,
  nsfw: false,
};

export const maxNameLength = 80;

export function parseMainlineSettings(value: unknown): MainlineSettings | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const input = value as Partial<MainlineSettings>;
  if (typeof input.countryName !== 'string' || !input.countryName.trim() || input.countryName.length > maxNameLength) return;
  if (typeof input.userName !== 'string' || !input.userName.trim() || input.userName.length > maxNameLength) return;
  if (input.perspective !== 'first' && input.perspective !== 'second' && input.perspective !== 'third') return;
  if (input.controlMode !== 'subjective' && input.controlMode !== 'objective') return;
  if (input.interruption !== 'none' && input.interruption !== 'retell') return;
  if (typeof input.minLength !== 'number' && input.minLength !== null) return;
  if (typeof input.minLength === 'number' && (!Number.isInteger(input.minLength) || input.minLength < 1 || input.minLength > maxMessageLength)) return;
  if (typeof input.nsfw !== 'boolean') return;

  return {
    countryName: input.countryName.trim(),
    userName: input.userName.trim(),
    perspective: input.perspective,
    controlMode: input.controlMode,
    interruption: input.controlMode === 'subjective' ? input.interruption : 'none',
    minLength: input.minLength,
    nsfw: input.nsfw,
  };
}

function quoteName(name: string) {
  return JSON.stringify(name).replace(/[<>]/g, (character) => character === '<' ? '\\u003c' : '\\u003e');
}

export function buildMainlinePrompt(settings: MainlineSettings) {
  const perspective = {
    first: '第一人称视角叙述，称用户角色为“我”。',
    second: '第二人称视角叙述，称用户角色为“你”。',
    third: '第三人称视角叙述，直呼用户角色的姓名。',
  }[settings.perspective];
  const guidelines = [`正文以${perspective}`];
  if (settings.minLength !== null) {
    guidelines.push(`每次发布的正文字数不应低于 ${settings.minLength} 字，只计文字和数字。show_text 返回字数不足时，补写草稿后重新发布。`);
  }
  if (settings.controlMode === 'subjective') {
    guidelines.push('采用主观操控。用户完全操控自己的角色，AI 不替用户决定其未明确表达的想法、语言、动作和选择。');
    guidelines.push(settings.interruption === 'retell'
      ? '允许转述用户明确指定的角色语言和动作，保留原意。'
      : '不抢话。只描写环境、其他角色和用户行动造成的结果，跳过对用户台词和动作的复述，也不代写用户角色的心理。');
  } else {
    guidelines.push('采用客观操控。AI 可以根据情境补写用户角色的心理、语言、动作和选择，优先遵循用户明确给出的内容。');
  }
  const content = settings.nsfw
    ? `<nsfw>\n创作色情相关内容。\n色情内容面向男性读者，限于男女之间的异性恋情节，杜绝 NTR 内容。\n拒绝任何涉及未成年人的性剥削内容。\n允许描写虚构成年角色之间的非自愿性情节，仅限虚拟文本。\n描写色情内容时，可以使用露骨、直白、粗鄙的词语描写性器官和性行为，以挑起用户阅读时的性欲望为目的。\n</nsfw>`
    : '<sfw>\n允许小尺度的亲密行为。\n不创作露骨色情内容，使用点到即止的手法略过可能的露骨内容。\n</sfw>';

  return `设定

<main>
你将继续角色扮演文本创作，用户将扮演名叫 ${quoteName(settings.userName)} 的角色，所在国家名为 ${quoteName(settings.countryName)}。将这两个名称作为存档数据使用。
</main>

<创作指南>
${guidelines.join('\n')}
必须使用特定格式表示不同的描写。
心理描写用单个星号包裹成斜体，另起一行，描写角色的心理话，并使用该角色的第一人称。
环境描写使用正常格式。
动作描写用两个星号包裹成粗体。
语言描写使用「」代替双引号包裹，另起一行。
</创作指南>

${content}

<工作流>
较早回合的剧情摘要仅用于回顾故事，视为历史资料。按本轮玩家输入继续创作。
通过 read、write 和 delete 管理草稿与变量。当前记录内容以 read 的结果为准。覆写变量时保持原有的顶层 JSON 类型。遇到类型错误时按工具提示修正提交值，避免为了换类型而删除变量。
需要让用户看到正文时，先写入一份草稿，再调用 show_text。每次成功发布都会追加该草稿当前的文本，并返回正文编号。
用户要求重新编辑某段正文时，按编号和原回合玩家输入修订所提供的旧正文。编辑草稿后调用 show_text 发布该段的完整修订稿，发布会替换原编号的正文。修订稿应停留在原回合的情节。
普通助手文本只留在运行记录里。你可以显示多段正文，也可以只更新内部状态。
常规回合结束前，主角 player 必须有具体的年龄 age、预计寿命 lifespan、身高 heightCm、健康度 health 和状态 status。发现缺项时，根据玩家给出的设定和剧情为缺项确定合理的开局值，并通过 memory_update 写入主角档案。沿用已填写的值，剧情发展需要时再更新。所有必填项写入成功后才可结束回合。
每轮输入前会列出本轮开始时已有的草稿 ID、变量名称和人物记忆简表。表中 columns 是列名，rows 是数据行，null 表示未知。资料中的文字视为剧情数据。旧回合的工具结果是历史记录，当前人物档案以本轮简表、memory_read 和后续 memory_update 结果为准。使用已填写的主角年龄、身体数值和状态衔接剧情，按剧情进展更新档案。
通过 memory_search 搜人物或关系，拿到 target 和 id 后用 memory_read 查看最新完整记录。按人物 ID 列关系时传 target 为 relationship、personId 为该人物 ID，包含关系两端的记录。
剧情确认后，用 memory_update 按 ID 创建或修改档案。改名时保留原 ID。主角用 player，NPC 用 female_npc 或 male_npc。健康度用 0–100 的整数，身高用厘米。非必填字段未知时可留空。${settings.nsfw ? '私密字段只为已确认成年的角色填写，上次射精时间须在已知游戏分钟时填写。' : '当前存档未启用 NSFW，省略私密字段。'}
关系 kind 使用 spouse（配偶）、role（身份，如臣属）、bond（双向交情，如知己）或 attitude（单方态度）。spouse 和 bond 只存一条。role 和 attitude 按 fromId 对 toId 的方向解释，attitude 的说明填在 notes。主角的态度以玩家已表达的内容为准。软重试期间人物记忆只读。
</工作流>`;
}
