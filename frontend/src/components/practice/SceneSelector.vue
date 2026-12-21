<script setup>
import { practiceState, practiceTopics, selectPracticeTopic } from '../../stores/practice'
</script>

<template>
  <div class="topic-grid">
    <button
      v-for="item in practiceTopics"
      :key="item.name"
      class="topic"
      :class="{ active: practiceState.selectedTopic === item.name }"
      type="button"
      :aria-pressed="practiceState.selectedTopic === item.name"
      @click="selectPracticeTopic(item.name)"
    >
      <strong>{{ item.icon }} {{ item.name }}</strong>
      <small>{{ item.description }}</small>
    </button>
  </div>
</template>
