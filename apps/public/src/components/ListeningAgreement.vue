<script setup lang="ts">
import { inject, onBeforeUnmount, ref, watch } from 'vue'
import { warmupAudioAuthorization } from '../services/audio-authorization'
import { audioPlayerKey } from '../services/audio-player'
import { useStatusStore } from '../stores/status-store'

const AGREEMENT_KEY = 'iaxweb.listeningAgreement'
const AGREEMENT_VERSION = '1'
const player = inject(audioPlayerKey)!
const status = useStatusStore()
const dialog = ref<HTMLDialogElement>()
const pendingNodeId = ref<string>()
const failed = ref(false)
let hideError: number | undefined
watch(() => Object.values(status.statusSnapshot).some(node => node.AUDIO), (available) => {
  if (available)
    warmupAudioAuthorization()
}, { immediate: true })
onBeforeUnmount(() => window.clearTimeout(hideError))

function hasAccepted(): boolean {
  try {
    return sessionStorage.getItem(AGREEMENT_KEY) === AGREEMENT_VERSION
  }
  catch {
    return false
  }
}

function toggle(nodeId: string): void {
  if (player.playingNodeId === nodeId || hasAccepted()) {
    void togglePlayer(nodeId)
    return
  }
  pendingNodeId.value = nodeId
  dialog.value?.showModal()
}

function accept(): void {
  const nodeId = pendingNodeId.value
  dialog.value?.close()
  if (!nodeId || !status.statusSnapshot[nodeId]?.AUDIO)
    return
  try {
    sessionStorage.setItem(AGREEMENT_KEY, AGREEMENT_VERSION)
  }
  catch {
    // With storage blocked, this confirmation applies only to this playback.
  }
  void togglePlayer(nodeId)
}

async function togglePlayer(nodeId: string): Promise<void> {
  failed.value = false
  window.clearTimeout(hideError)
  try {
    await player.toggle(nodeId)
  }
  catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError')
      return
    failed.value = true
    hideError = window.setTimeout(() => failed.value = false, 4000)
  }
}

watch(() => pendingNodeId.value && status.statusSnapshot[pendingNodeId.value]?.AUDIO, (available) => {
  if (!available)
    dialog.value?.close()
})

defineExpose({ toggle })
</script>

<template>
  <p v-if="failed" role="alert" class="listening-error">
    暂时无法开始收听，请重试
  </p>
  <dialog
    ref="dialog"
    class="site-dialog listening-agreement"
    aria-labelledby="listening-heading"
    @click.self="dialog?.close()"
    @close="pendingNodeId = undefined"
  >
    <header>
      <h2 id="listening-heading">
        在线收听须知
      </h2>
    </header>
    <article>
      <p>欢迎收听浙江业余无线电联网中继。</p>
      <p>本站提供的实时音频仅供个人收听及无线电信号测试使用。为了尊重和保护每一位无线电爱好者的合法权益，请遵守以下约定。</p>
      <ul>
        <li><strong>禁止录制。</strong>不得以录音、录屏或其他方式保存本站音频。</li>
        <li><strong>禁止传播。</strong>不得以任何形式转播、转发、公开发布或二次传播通联内容。</li>
        <li><strong>尊重隐私。</strong>不得收集、披露或不当利用通联中涉及的个人信息。</li>
      </ul>
      <h3>免责声明</h3>
      <p>本站提供实时音频传输服务，通联内容由无线电发射方自主产生，相关言论仅代表发言者本人，不代表本站立场。</p>
      <p>请您遵守国家有关无线电管理及互联网信息服务的法律法规，依法使用本服务。</p>
      <p>感谢您的理解与配合，73！</p>
    </article>
    <footer>
      <button type="button" @click="dialog?.close()">
        取消
      </button>
      <button type="button" class="agree" @click="accept">
        同意并收听
      </button>
    </footer>
  </dialog>
</template>

<style>
.listening-error {
  position: fixed;
  z-index: 50;
  bottom: 4rem;
  left: 50%;
  transform: translateX(-50%);
  padding: 0.65rem 1rem;
  border: 1px solid #70504b;
  border-radius: 0.6rem;
  background: #251e22;
  color: #ffcec3;
  white-space: nowrap;
}

.listening-agreement[open] {
  display: flex;
  flex-direction: column;
}

.listening-agreement header {
  padding-top: 1.25rem;
}

.listening-agreement h2 {
  font-size: 1.125rem;
}

.listening-agreement article {
  padding-block: 0.4rem 0.8rem;
  overflow-y: auto;
  overscroll-behavior: contain;
  color: #c1ceda;
  font-size: 0.9rem;
  line-height: 1.8;
}

.listening-agreement p {
  margin: 0;
}

.listening-agreement article > * + * {
  margin-top: 0.65rem;
}

.listening-agreement ul {
  padding-inline-start: 1.15rem;
  list-style: disc;
}

.listening-agreement li + li {
  margin-top: 0.3rem;
}

.listening-agreement li::marker {
  color: #80d7d2;
}

.listening-agreement strong,
.listening-agreement h3 {
  font-weight: 650;
  color: #ebf3fb;
}

.listening-agreement footer {
  display: flex;
  justify-content: flex-end;
  gap: 0.65rem;
  padding: 0.9rem 1.35rem 1.1rem;
  border-top: 1px solid #2d4050;
}

.listening-agreement button {
  min-height: 2.5rem;
  padding-inline: 1rem;
  border: 1px solid #415463;
  border-radius: 0.4rem;
  font-size: 0.875rem;
  cursor: pointer;
}

.listening-agreement .agree {
  border-color: #80d7d2;
  background: #80d7d2;
  color: #10282c;
  font-weight: 600;
}

.listening-agreement button:hover {
  border-color: #b9ecea;
}

.listening-agreement .agree:hover {
  background: #b9ecea;
}

.listening-agreement button:focus-visible {
  outline: 2px solid #5dbfbd;
  outline-offset: 2px;
}
</style>
