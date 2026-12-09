<script setup lang="ts">
import { pages } from '../router/pages'
</script>

<template>
  <main class="home">
    <h1>Утилиты</h1>
    <ul>
      <li v-for="page in pages" :key="page.slug">
        <RouterLink :to="'/' + page.slug">{{ page.title }}</RouterLink>
      </li>
    </ul>
  </main>
</template>

<style scoped>
:global(html:has(.home)) {
  color-scheme: light dark;
}

:global(body:has(.home)) {
  margin: 8px;
}

.home {
  box-sizing: content-box;
  max-width: 36rem;
  margin: 4rem auto;
  padding: 0 1.25rem;
  font: 1rem/1.5 system-ui, sans-serif;
  -webkit-font-smoothing: auto;
}

h1 {
  margin: 0 0 1rem;
}

ul {
  list-style: none;
  padding: 0;
}

a {
  display: inline-block;
  padding: .4rem 0;
}
</style>
