<script setup lang="ts">
const rings = Array.from({ length: 48 }, (_, i) => {
  const t = i / 47;
  return [-1, 1].map((direction) => {
    const cx = 360 + direction * (142 + 18 * Math.sin(t * Math.PI * 2));
    return {
      cx,
      cy: 280,
      rx: 102 + t * 84,
      ry: 188 - t * 64,
      transform: `rotate(${direction * (t * 86 - 36)} ${cx} 280)`,
      stroke: direction < 0 ? "url(#sea)" : "url(#ice)",
      opacity: 0.48 + 0.45 * t,
    };
  });
}).flat();
</script>

<template>
  <svg aria-hidden="true" viewBox="0 0 720 560" fill="none">
    <defs>
      <linearGradient id="sea" x1="0" y1="0" x2="1" y2="1">
        <stop stop-color="#bffff1" />
        <stop offset=".46" stop-color="#56efc9" />
        <stop offset="1" stop-color="#155950" />
      </linearGradient>
      <linearGradient id="ice" x1="1" y1="1" x2="0" y2="0">
        <stop stop-color="#d7fffe" />
        <stop offset=".55" stop-color="#83baba" />
        <stop offset="1" stop-color="#294c55" />
      </linearGradient>
      <pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse">
        <circle cx="12" cy="12" r="1" fill="#435559" />
      </pattern>
      <radialGradient id="fade">
        <stop stop-color="white" />
        <stop offset="1" stop-color="white" stop-opacity="0" />
      </radialGradient>
      <mask id="mask"><rect width="720" height="560" fill="url(#fade)" /></mask>
    </defs>
    <rect width="720" height="560" fill="url(#dots)" mask="url(#mask)" />
    <g stroke="#3b595a" stroke-dasharray="3 8">
      <circle cx="360" cy="280" r="258" />
      <path d="M20 280H700M360 0V560" />
    </g>
    <g transform="rotate(-23 360 280)">
      <ellipse
        v-for="(ring, i) in rings"
        :key="i"
        v-bind="ring"
        stroke-width="1.25"
      />
      <path d="M218 280H502" stroke="#9ce5d5" stroke-dasharray="3 6" />
      <g fill="#72f4d0" stroke="#173b34" stroke-width="8">
        <circle cx="218" cy="280" r="12" />
        <circle cx="502" cy="280" r="12" fill="#ecffff" />
      </g>
      <g transform="rotate(23 360 280)">
        <circle cx="360" cy="280" r="36" fill="#101c1e" stroke="#77dac5" />
        <path
          d="M347 277h26v20h-26zM352 277v-6a8 8 0 0 1 16 0v6m-8 8v4"
          stroke="#73f5cf"
          stroke-width="3"
          stroke-linejoin="round"
          stroke-linecap="round"
        />
      </g>
      <g class="packet" fill="var(--accent)">
        <circle cx="218" cy="280" r="12" opacity=".2" />
        <circle cx="218" cy="280" r="5" />
      </g>
      <g class="packet returning" fill="var(--text)">
        <circle cx="502" cy="280" r="12" opacity=".2" />
        <circle cx="502" cy="280" r="5" />
      </g>
    </g>
    <circle
      class="echo"
      cx="360"
      cy="280"
      r="36"
      stroke="var(--accent)"
      stroke-width="2"
    />
    <g fill="#73f5cf">
      <circle cx="360" cy="22" r="4" />
      <circle cx="360" cy="538" r="4" />
    </g>
  </svg>
</template>

<style scoped>
.packet,
.echo {
  opacity: 0;
}
@media (prefers-reduced-motion: no-preference) {
  .packet {
    --travel: 106px;
    animation: transmit 2.2s ease-in-out 2;
  }
  .returning {
    --travel: -106px;
  }
  .echo {
    transform-origin: 360px 280px;
    animation: receive 2.2s ease-out 2;
  }
  @keyframes transmit {
    0%,
    12% {
      opacity: 0;
      transform: translateX(0);
    }
    20%,
    48% {
      opacity: 1;
    }
    58%,
    100% {
      opacity: 0;
      transform: translateX(var(--travel));
    }
  }
  @keyframes receive {
    0%,
    46% {
      opacity: 0;
      transform: scale(0.92);
    }
    54% {
      opacity: 0.95;
    }
    78%,
    100% {
      opacity: 0;
      transform: scale(1.85);
    }
  }
}
</style>
