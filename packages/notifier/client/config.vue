<template>
  <k-comment v-for="item in notifiers" :type="item.type">
    <render :children="Element.parse(item.content)"></render>
  </k-comment>
</template>

<script setup lang="ts">

import { Element } from '@cordisjs/element'
import type {} from '@cordisjs/loader-webui/client'
import { useContext, useRpc } from '@cordisjs/client'
import type NotifierService from '../src'
import { computed, FunctionalComponent, h, resolveComponent } from 'vue'

const { state, remote } = useRpc<NotifierService.State, NotifierService.Expose>()
const ctx = useContext()

const notifiers = computed(() => {
  return state.value.notifiers.filter((item) => {
    return item.entryId === ctx.manager.currentEntry!.id && item.content
  })
})

const forward = ['div', 'ul', 'ol', 'li', 'br', 'span', 'p', 'img', 'audio', 'video', 'b', 'strong', 'i', 'em', 'u', 'ins', 's', 'del', 'code']

const render: FunctionalComponent<{ children: Element[] }> = ({ children }, ctx) => {
  return children.map(({ type, attrs, children }) => {
    if (type === 'text') {
      return attrs.content
    } else if (forward.includes(type)) {
      return h(type, attrs, {
        default: () => render({ children }, ctx),
      })
    } else if (type === 'spl') {
      return h('span', { class: 'spoiler', ...attrs }, {
        default: () => render({ children }, ctx),
      })
    } else if (type === 'button') {
      return h(resolveComponent('el-button'), {
        ...attrs,
        onClick: () => {
          remote.button(attrs.onClick).catch((error) => console.error(error))
        },
      }, {
        default: () => render({ children }, ctx),
      })
    } else if (type === 'progress') {
      return h(resolveComponent('el-progress'), attrs, {
        default: () => render({ children }, ctx),
      })
    } else if (type === 'template') {
      return render({ children }, ctx)
    }
  })
}

</script>

<style scoped lang="scss">

</style>
