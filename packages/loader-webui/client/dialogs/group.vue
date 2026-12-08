<template>
  <el-dialog
    :model-value="ctx.manager.dialogCreateGroup !== undefined"
    @update:model-value="ctx.manager.dialogCreateGroup = undefined"
    title="创建分组"
    destroy-on-close
    @open="handleOpen"
  >
    <el-input ref="inputEl" v-model="input" @keydown.enter.stop.prevent="action"/>
    <template #footer>
      <el-button @click="ctx.manager.dialogCreateGroup = undefined">取消</el-button>
      <el-button type="primary" @click="action">确定</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">

import { computed, ref, watch } from 'vue'
import { useContext, useRouter, useRpc } from '@cordisjs/client'
import { useAutoFocus } from '../utils'
import type { Expose, State } from '../../src'

const input = ref('')
const inputEl = ref()

const show = ref(false)
const ctx = useContext()
const router = useRouter()
const { remote } = useRpc<State, Expose>()

const handleOpen = useAutoFocus(inputEl)

const createGroup = computed(() => ctx.manager.dialogCreateGroup)

watch(createGroup, (value) => {
  if (!value) return
  show.value = true
})

async function action() {
  const id = await remote.createConfig({
    name: '@cordisjs/group',
    parent: createGroup.value,
    label: input.value || undefined,
    // the members of a group are evaluated by their own specs (`!!raw` in YAML)
    config: { __rawValue: [] },
  })
  router.replace('/plugins/' + id)
  ctx.manager.dialogCreateGroup = undefined
}

</script>
