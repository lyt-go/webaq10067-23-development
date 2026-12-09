<template>
  <section class="page checklist-page">
    <header class="page-head">
      <div>
        <h2>捆包检查清单</h2>
        <p class="page-desc">
          同一次生产发布的拆包分片入口在此集中领用与批量浏览器复验；实际访问证据、脚本传输与领用单状态统一落盘，
          支持两个生产发布并发隔离、失败分片在原领用单内重测，以及已完成首开证据的原始复查。
        </p>
      </div>
    </header>
    <ReverifyChecklist />
  </section>
</template>

<script setup lang="ts">
import ReverifyChecklist from '@/components/ReverifyChecklist.vue'
</script>
