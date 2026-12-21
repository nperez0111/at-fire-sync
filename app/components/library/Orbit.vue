<template>
  <svg class="bookmark-orbit" viewBox="0 0 300 208" aria-hidden="true">
    <g fill="#a0b6ff">
      <path
        d="M37 67q1 10 9 11-8 1-9 11-1-10-9-11 8-1 9-11M201 13q1 8 7 9-6 1-7 9-1-8-7-9 6-1 7-9"
      />
      <circle cx="92" cy="33" r="2" />
      <circle cx="220" cy="125" r="2" />
      <circle cx="14" cy="124" r="1.5" />
      <circle cx="266" cy="87" r="1.5" />
      <circle cx="164" cy="48" r="1.5" />
      <circle cx="182" cy="128" r="1" />
    </g>
    <path fill="#ff985c" d="M244 98q1 8 7 9-6 1-7 9-1-8-7-9 6-1 7-9" />
    <path fill="#354dac" d="M0 164Q138 103 300 176V208H0Z" />
    <path
      fill="#5273d4"
      d="M0 164Q49 142 122 138l-34 15 42-1-34 19-44 1-19 36H0ZM190 142q58 9 110 34v32h-41l-16-18 25-2-75-22 28-3Z"
    />
    <path
      stroke="#b8cdff"
      stroke-width="4"
      d="M0 164Q138 103 300 176M36 181l31-5m89-23 27 3m-5 25 42 9"
    />
    <path
      stroke="#a0b6ff"
      stroke-width="1.5"
      stroke-dasharray="3 6"
      d="M108 76C-92 173 64 211 228 80S146 60 136 64"
    />
    <g transform="translate(117 90) rotate(-21)" stroke="#302e4d" stroke-width="2.5">
      <path fill="#ff872e" d="M-5 14Q-39 53-61 8Q-40 24-19 7" />
      <path fill="#fff3d8" d="M-61 8q9 20 24 22l-5-7 7-1-3-5Z" />
      <path
        fill="white"
        d="M-17 9q-8 4-12 21l8 3 7-10-3 23h12l6-11 3 11h12l-3-23q19 9 23-10l-7-3-12 5Z"
      />
      <image href="/mark.svg" x="-31" y="-37" width="62" height="62" />
    </g>
    <g fill="#ff7940" stroke="#fff3d8" stroke-width="2">
      <path transform="translate(170 77) rotate(23)" d="M-8-12H8v24L0 6l-8 6Z" />
      <path transform="translate(245 52) rotate(34) scale(.8)" d="M-8-12H8v24L0 6l-8 6Z" />
      <path transform="translate(59 145) rotate(-25) scale(.68)" d="M-8-12H8v24L0 6l-8 6Z" />
    </g>
  </svg>
</template>
<style scoped>
#library .library-rail svg.bookmark-orbit {
  width: 100%;
  height: auto;
  margin-top: auto;
  stroke: none;
}
@media (max-height: 640px) {
  #library .bookmark-orbit {
    display: none;
  }
}
</style>
