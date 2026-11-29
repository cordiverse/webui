<template>
  <k-content v-if="currentEntry">
    <k-markdown :source="content"/>
  </k-content>
</template>

<script lang="ts" setup>

import { computed, ref, watch } from 'vue'
import { useContext, useRouter, useRpc } from '@cordisjs/client'
import { Expose, State } from '../../src'

const ctx = useContext()
const router = useRouter()
const { state, remote } = useRpc<State, Expose>()

// FIXME locale with fallback
const locale = ref('')

const currentEntry = computed(() => ctx.manager.currentEntry!)
const readme = computed(() => state.value.packages[currentEntry.value.name]?.readme)

const content = computed(() => {
  if (!readme.value) return undefined
  return readme.value[locale.value]
})

watch(content, async (value) => {
  // use `null` to trigger watcher
  if (value || value === undefined) return
  await remote.getPackageReadme({
    name: currentEntry.value.name,
    locale: locale.value,
  })
}, { immediate: true })

</script>
