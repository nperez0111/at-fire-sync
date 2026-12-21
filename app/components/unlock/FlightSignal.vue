<template>
  <svg
    width="112"
    height="32"
    viewBox="0 0 112 32"
    aria-hidden="true"
    focusable="false"
    fill="currentColor"
  >
    <path
      d="M6 22 Q56 -2 106 22"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-dasharray="0 6.5"
    />
    <path d="M6 18q.7 3.4 3.5 4-2.8.6-3.5 4-.7-3.4-3.5-4 2.8-.6 3.5-4Z" />
    <path class="receiver" d="M106 18q.7 3.4 3.5 4-2.8.6-3.5 4-.7-3.4-3.5-4 2.8-.6 3.5-4Z" />
    <path
      class="traveler"
      transform="translate(56 10)"
      d="M0 -6q1 5.2 5.5 6-4.5.8-5.5 6-1-5.2-5.5-6 4.5-.8 5.5-6Z"
    />
  </svg>
</template>

<style scoped>
svg {
  display: block;
  color: #819de6;
}

.traveler {
  fill: #ff873f;
}

@media (prefers-reduced-motion: no-preference) {
  @supports (offset-path: path('M6 22 Q56 -2 106 22')) {
    .traveler {
      transform: none;
      offset-path: path('M6 22 Q56 -2 106 22');
      offset-rotate: 0deg;
      animation: fly 2.4s ease-in-out infinite;
    }

    .receiver {
      animation: receive 2.4s ease-in-out infinite;
    }
  }
}

@keyframes fly {
  0% {
    opacity: 0;
  }
  10% {
    opacity: 1;
    offset-distance: 0%;
  }
  70% {
    opacity: 1;
    offset-distance: 100%;
  }
  82%,
  100% {
    opacity: 0;
    offset-distance: 100%;
  }
}

@keyframes receive {
  0%,
  60%,
  100% {
    opacity: 0.72;
  }
  80% {
    opacity: 1;
  }
}

@media (forced-colors: active) {
  svg {
    color: CanvasText;
  }

  .traveler {
    fill: Highlight;
  }
}
</style>
