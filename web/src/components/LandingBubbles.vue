<template>
  <svg viewBox="0 0 500 280" aria-hidden="true">
    <defs>
      <radialGradient id="jade" cx="35%" cy="22%" r="80%">
        <stop stop-color="#b5ffe5" />
        <stop offset=".42" stop-color="#72efc4" />
        <stop offset=".79" stop-color="#36c99a" />
        <stop offset=".95" stop-color="#15a77e" />
        <stop offset="1" stop-color="#41cfa5" />
      </radialGradient>
      <radialGradient id="milk" cx="44%" cy="26%" r="77%">
        <stop stop-color="white" />
        <stop offset=".66" stop-color="#f8fffd" />
        <stop offset=".86" stop-color="#e3f1ed" />
        <stop offset=".96" stop-color="#c2dcd5" />
        <stop offset="1" stop-color="#e0efeb" />
      </radialGradient>
      <linearGradient id="gold" x2=".7" y2="1">
        <stop stop-color="#fff3a7" />
        <stop offset=".65" stop-color="#ffd353" />
        <stop offset="1" stop-color="#f5ad21" />
      </linearGradient>
      <filter id="shadow" x="-40%" y="-40%" width="190%" height="200%">
        <feDropShadow
          dy="3"
          stdDeviation="3"
          flood-color="#174339"
          flood-opacity=".12"
        />
        <feDropShadow
          dy="14"
          stdDeviation="13"
          flood-color="#12664c"
          flood-opacity=".14"
        />
      </filter>
      <filter id="blur"><feGaussianBlur stdDeviation="3" /></filter>
      <path
        id="star"
        d="M0-26Q4-5 22-2Q27 0 22 2Q5 5 2 25Q0 30-2 25Q-5 5-22 2Q-27 0-22-2Q-5-5-2-25Q0-30 2-25"
      />
    </defs>
    <ellipse
      cx="250"
      cy="145"
      rx="227"
      ry="79"
      transform="rotate(-13 250 145)"
      fill="none"
      stroke="#95d4c3"
      stroke-width="1.5"
      stroke-dasharray="2 8"
      stroke-linecap="round"
    />
    <circle cx="66" cy="80" r="7" fill="url(#jade)" />
    <circle cx="438" cy="181" r="5" fill="#68d8b2" />
    <use
      href="#star"
      transform="translate(363 47) scale(.84)"
      fill="url(#gold)"
    />
    <use href="#star" transform="translate(395 75) scale(.36)" fill="#57d6ac" />
    <use
      href="#star"
      transform="translate(73 196) scale(.58)"
      fill="url(#gold)"
    />
    <g transform="rotate(-10 202 125)" filter="url(#shadow)">
      <path
        d="M97 119C97 66 145 30 211 30S324 66 324 119 276 208 208 208Q184 208 167 203L130 219Q119 223 122 210L129 181Q97 158 97 119"
        fill="url(#jade)"
      />
      <path
        d="M127 84Q148 50 206 45"
        fill="none"
        stroke="#fff"
        opacity=".52"
        stroke-width="8"
        stroke-linecap="round"
        filter="url(#blur)"
      />
      <g fill="#064737">
        <rect x="162" y="97" width="14" height="28" rx="7" />
        <rect x="240" y="97" width="14" height="28" rx="7" />
      </g>
      <path
        d="M187 135q20 27 42 0"
        fill="none"
        stroke="#064737"
        stroke-width="8"
        stroke-linecap="round"
      />
    </g>
    <g transform="rotate(10 318 171)" filter="url(#shadow)">
      <path
        fill="url(#milk)"
        d="M228 173C228 131 266 102 319 102S410 131 410 173Q410 201 385 222L391 244Q394 255 382 251L354 239Q338 244 319 244C266 244 228 215 228 173"
      />
      <g fill="#215449">
        <rect x="282" y="156" width="11" height="22" rx="6" />
        <rect x="342" y="156" width="11" height="22" rx="6" />
      </g>
      <path
        d="M302 186q15 20 31 0"
        stroke="#215449"
        fill="none"
        stroke-width="6.5"
        stroke-linecap="round"
      />
    </g>
    <path
      d="M263 122Q293 98 340 108"
      stroke="white"
      stroke-width="6"
      stroke-linecap="round"
      fill="none"
      filter="url(#blur)"
    />
    <g fill="#f3a39c" opacity=".44">
      <ellipse cx="271" cy="177" rx="10" ry="5" />
      <ellipse cx="352" cy="191" rx="10" ry="5" />
    </g>
  </svg>
</template>
