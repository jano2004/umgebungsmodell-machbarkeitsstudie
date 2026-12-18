<script setup lang="ts">
// Zahlenfeld im deutschen Format (Komma). Übernimmt den Wert bei Enter oder
// beim Verlassen des Feldes. Leeres Feld = null, wenn nullable.
import { ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  modelValue: number | null
  digits?: number
  unit?: string
  min?: number
  max?: number
  nullable?: boolean
  placeholder?: string
  disabled?: boolean
}>(), { digits: 2, unit: '', nullable: false, placeholder: '', disabled: false })
const emit = defineEmits<{ (e: 'update:modelValue', v: number | null): void }>()

const fmt = (v: number | null) => v === null || Number.isNaN(v) ? ''
  : v.toLocaleString('de-DE', { minimumFractionDigits: props.digits, maximumFractionDigits: props.digits, useGrouping: false })
const text = ref(fmt(props.modelValue))
const bad = ref(false)
watch(() => props.modelValue, v => { text.value = fmt(v); bad.value = false })

function commit() {
  const t = text.value.trim().replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')
  if (t === '') {
    if (props.nullable) { emit('update:modelValue', null); bad.value = false } else text.value = fmt(props.modelValue)
    return
  }
  let v = Number(t)
  if (!Number.isFinite(v)) { bad.value = true; return }
  if (props.min !== undefined) v = Math.max(props.min, v)
  if (props.max !== undefined) v = Math.min(props.max, v)
  v = Math.round(v * 10 ** props.digits) / 10 ** props.digits
  bad.value = false
  if (v !== props.modelValue) emit('update:modelValue', v)
  text.value = fmt(v)
}
</script>

<template>
  <span class="nf" :class="{ bad }">
    <input v-model="text" :placeholder="placeholder" :disabled="disabled" inputmode="decimal"
      @change="commit" @keydown.enter="($event.target as HTMLInputElement).blur()" />
    <span v-if="unit" class="u">{{ unit }}</span>
  </span>
</template>

<style scoped>
.nf { display: flex; align-items: center; gap: 4px; min-width: 0; }
.nf input { width: 100%; min-width: 0; text-align: right; font-variant-numeric: tabular-nums; }
.nf.bad input { border-color: var(--violation); }
.u { color: var(--muted); font-size: 11px; white-space: nowrap; }
</style>
