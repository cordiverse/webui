<template>
  <detail-dialog/>
  <confirm-dialog/>
  <manual-dialog/>
</template>

<script lang="ts" setup>

import { computed, provide } from 'vue'
import { useRpc } from '@cordisjs/client'
import type { Expose, State } from '../src'
import DetailDialog from './detail.vue'
import ConfirmDialog from './confirm.vue'
import ManualDialog from './manual.vue'
import { kActivePackage, kDependencies, kPackagesMap, kRefresh, kShowConfirm, kShowManual } from './context'
import { activePackage, showConfirm, showManual } from './store'

const { state, remote } = useRpc<State, Expose>()

const market = computed(() => state.value.market)
const deps = computed(() => state.value.dependencies)
const packagesMap = computed(() => market.value?.data ?? {})

function requestRefresh() {
  remote.refresh().catch((error) => console.error(error))
}

provide(kActivePackage, activePackage)
provide(kPackagesMap, packagesMap)
provide(kDependencies, deps)
provide(kRefresh, requestRefresh)
provide(kShowConfirm, showConfirm)
provide(kShowManual, showManual)

</script>
