<script setup lang="ts">
import book from '@tabler/icons/outline/book.svg?url'
import download from '@tabler/icons/outline/download.svg?url'
import play from '@tabler/icons/outline/player-play.svg?url'
import microphone from '@tabler/icons/outline/microphone.svg?url'
import screen from '@tabler/icons/outline/device-desktop.svg?url'
import language from '@tabler/icons/outline/language.svg?url'
import game from '@tabler/icons/outline/device-gamepad-2.svg?url'
import browser from '@tabler/icons/outline/browser.svg?url'
import books from '@tabler/icons/outline/books.svg?url'
import settings from '@tabler/icons/outline/settings.svg?url'
import server from '@tabler/icons/outline/server.svg?url'
import message from '@tabler/icons/outline/message-circle.svg?url'
import help from '@tabler/icons/outline/help-circle.svg?url'
import code from '@tabler/icons/outline/code.svg?url'
import license from '@tabler/icons/outline/license.svg?url'
import cpu from '@tabler/icons/outline/cpu.svg?url'
import volume from '@tabler/icons/outline/volume.svg?url'
import cloud from '@tabler/icons/outline/cloud.svg?url'

const icons = { book, download, play, microphone, screen, language, game, browser, books, settings, server, message, help, code, license, cpu, volume, cloud }

defineProps<{
  url: string
  title: string
  description?: string
  logo?: string
  icon?: keyof typeof icons
}>()
</script>

<template>
  <div class="linkcard">
    <a :href="url">
      <div v-if="logo" class="logo"><img :src="logo" alt="" loading="lazy" /></div>
      <span v-else-if="icon" class="linkcard-icon" :style="{ maskImage: `url(${JSON.stringify(icons[icon])})` }" aria-hidden="true" />
      <span class="description">
        <span class="linkcard-title">{{ title }}</span>
        <span v-if="description" class="linkcard-summary">{{ description }}</span>
      </span>
      <span v-if="!icon" class="linkcard-arrow" aria-hidden="true">↗</span>
    </a>
  </div>
</template>
