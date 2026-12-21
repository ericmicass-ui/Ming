<template>
<div class="modal-backdrop hidden" id="modalBackdrop">
  <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
    <div class="modal-header"><h3 id="modalTitle">使用说明</h3><button class="icon-button modal-x" id="modalClose" type="button" aria-label="关闭">×</button></div>
    <div id="modalBody"></div>
    <div class="modal-actions"><button class="btn primary" id="modalCloseBottom" type="button">完成</button></div>
  </div>
</div>
<div class="toast" id="toast" role="status" aria-live="polite"></div>
</template>
