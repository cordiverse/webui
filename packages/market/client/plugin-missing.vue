<template>
  <k-comment type="primary">
    <p v-if="inMarket">
      此插件尚未安装, <a class="install-link" @click="onInstall">点击安装</a>。
    </p>
    <p v-else>
      此插件尚未安装, <a class="install-link" @click="onSearch">前往插件市场搜索</a>。
    </p>
  </k-comment>
</template>

<script lang="ts" setup>

import { computed } from 'vue'
import { useRouter, useRpc } from '@cordisjs/client'
import type { Expose, State } from '../src'
import { activePackage } from './store'

const props = defineProps<{ name: string }>()

const router = useRouter()
const { state } = useRpc<State, Expose>()

const inMarket = computed(() => !!state.value.market?.data?.[props.name])

function onInstall() {
  activePackage.value = { name: props.name, bulkModeEnabled: false }
}

function onSearch() {
  router.push('/market?keyword=' + encodeURIComponent(props.name))
}

</script>

<style lang="scss" scoped>

.install-link {
  color: var(--accent);
  cursor: pointer;
}

</style>
