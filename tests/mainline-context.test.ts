import assert from 'node:assert/strict';
import test from 'node:test';
import { mainlineCompressionEnd, parseMainlineSummary, parseMainlineSummarySource, summarizeMainlineTurns, type MainlineTranscriptEntry } from '../src/lib/mainline-context';

test('压缩从回合边界截断，保留活跃回合和最近指定回合', () => {
  const entries: MainlineTranscriptEntry[] = [
    { kind: 'player', content: '入宫' }, { kind: 'text', content: '入殿' }, { kind: 'text', content: '落座' },
    { kind: 'player', content: '议事' }, { kind: 'text', content: '下诏' }, { kind: 'player', content: '起身' },
  ];
  assert.equal(mainlineCompressionEnd(entries, 0), 5);
  assert.equal(mainlineCompressionEnd(entries, 1), 3);
  assert.equal(mainlineCompressionEnd(entries, 2), 0);
});

test('摘要分批遵守请求体积上限，按顺序传递上批摘要并移除正文统计', async () => {
  const entries: MainlineTranscriptEntry[] = [
    { kind: 'player', content: '雨'.repeat(12_000) },
    { kind: 'text', content: '雪'.repeat(12_000), metrics: { inputTokens: 1200 } },
  ];
  const batches: { previous?: string; source: MainlineTranscriptEntry[] }[] = [];
  const result = await summarizeMainlineTurns(entries, '已有摘要', async (previous, source) => {
    assert.deepEqual(parseMainlineSummarySource(source), source);
    batches.push({ previous, source });
    return '摘要 ' + batches.length;
  }, new AbortController().signal);
  assert.deepEqual(batches, [
    { previous: '已有摘要', source: [entries[0]] },
    { previous: '摘要 1', source: [{ kind: 'text', content: entries[1].content }] },
  ]);
  assert.equal(result, '摘要 2');
});

test('摘要输入校验拒绝空白、错误记录类型和超长内容', () => {
  assert.equal(parseMainlineSummary('  摘要  '), '摘要');
  assert.equal(parseMainlineSummary('   '), undefined);
  assert.equal(parseMainlineSummary('雨'.repeat(4_000)), undefined);
  assert.equal(parseMainlineSummarySource([{ kind: 'draft', content: '草稿' }]), undefined);
  assert.equal(parseMainlineSummarySource([{ kind: 'text', content: '雨'.repeat(24_000) }]), undefined);
});
