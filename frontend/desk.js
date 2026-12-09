const button = document.querySelector('#open');
const profileSection = document.querySelector('#profile');

// 图册三段观察路线与拆包分片的对应关系（前三个分片可直接点对应路段展开）。
const SHARD_BY_SEGMENT = ['CHUN-0001', 'CHUN-0002', 'CHUN-0003'];

function params() {
  return new URLSearchParams(window.location.search);
}

function releaseId() {
  return params().get('release') || window.__VERIFY_RELEASE__ || 'REL-CURRENT';
}

button.addEventListener('click', async () => {
  const { renderProfile } = await import('./profile.js');
  renderProfile(profileSection);
  enhanceSegments();
});

function enhanceSegments() {
  const items = profileSection.querySelectorAll('ol > li');
  items.forEach((li, index) => {
    if (li.querySelector('[data-expand-shard]')) return;
    const chunkCode = SHARD_BY_SEGMENT[index] || `CHUN-000${index + 1}`;
    const expandButton = document.createElement('button');
    expandButton.type = 'button';
    expandButton.className = 'shard-expand-btn';
    expandButton.setAttribute('data-expand-shard', '1');
    expandButton.dataset.segmentIndex = String(index);
    expandButton.dataset.chunkCode = chunkCode;
    expandButton.textContent = '展开分片';

    const panel = document.createElement('div');
    panel.className = 'shard-panel';
    panel.dataset.shardPanel = chunkCode;

    li.appendChild(expandButton);
    li.appendChild(panel);
    expandButton.addEventListener('click', () => expandShardClick(expandButton, panel));
  });

  // 复验入口可能指定不在内置三段映射里的分片：补一个专用展开入口。
  const targetShard = params().get('shard');
  if (targetShard && !profileSection.querySelector(`[data-expand-shard][data-chunk-code="${cssEscape(targetShard)}"]`)) {
    const entry = document.createElement('div');
    entry.className = 'shard-target-entry';
    const expandButton = document.createElement('button');
    expandButton.type = 'button';
    expandButton.className = 'shard-expand-btn';
    expandButton.setAttribute('data-expand-shard', '1');
    expandButton.setAttribute('data-target-shard', '1');
    expandButton.dataset.chunkCode = targetShard;
    expandButton.textContent = `展开分片 ${targetShard}`;
    const panel = document.createElement('div');
    panel.className = 'shard-panel';
    panel.dataset.shardPanel = targetShard;
    expandButton.addEventListener('click', () => expandShardClick(expandButton, panel));
    entry.append(expandButton, panel);
    profileSection.appendChild(entry);
  }

  if (targetShard) {
    const targetButton = profileSection.querySelector(
      `[data-expand-shard][data-chunk-code="${cssEscape(targetShard)}"]`,
    );
    if (targetButton) targetButton.setAttribute('data-target-shard', '1');
  }
}

function renderInlineError(panel, message) {
  const box = document.createElement('div');
  box.setAttribute('data-shard-error', '1');
  box.className = 'shard-error';
  box.textContent = message || '分片展开失败，继续展开只看到空白';
  panel.replaceChildren(box);
}

async function expandShardClick(expandButton, panel) {
  const chunkCode = expandButton.dataset.chunkCode || '';
  panel.textContent = '分片展开中…';
  try {
    const shardModule = await import('./shard.js');
    const detail = await shardModule.loadShardDetail({
      chunkCode,
      releaseId: releaseId(),
      segmentIndex: Number(expandButton.dataset.segmentIndex || 0),
    });
    shardModule.renderShardDetail(panel, detail);
  } catch (error) {
    const message = error instanceof Error ? error.message : '分片展开失败，继续展开只看到空白';
    try {
      const shardModule = await import('./shard.js');
      shardModule.renderShardError(panel, message);
    } catch {
      renderInlineError(panel, message);
    }
  }
}

function cssEscape(value) {
  return String(value).replace(/["\\]/g, '\\$&');
}
