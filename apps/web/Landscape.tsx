export default function Landscape() {
  return (
    <svg className="landscape" viewBox="0 0 440 145" fill="none" aria-hidden>
      <defs>
        <linearGradient id="fade">
          <stop stopColor="white" stopOpacity="0" />
          <stop offset=".21" stopColor="white" />
          <stop offset=".85" stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <mask id="edge">
          <path fill="url(#fade)" d="M0 0h440v145H0z" />
        </mask>
        <path id="pine" d="M-1 0v-5h-7l4-6h-3l5-8h-3l5-10 5 10H2l5 8H4l4 6H1v5Z" />
        <path
          id="bird"
          d="M0 0q5-2 9 3 3-7 9-7"
          stroke="#386f5a"
          strokeWidth="1.35"
          strokeLinecap="round"
        />
      </defs>
      <circle cx="258" cy="75" r="34" fill="#f3ad70" />
      <g mask="url(#edge)">
        <path
          d="M0 124 Q70 112 114 89 T184 72 Q210 81 225 85L257 84 Q288 57 308 58 Q327 56 356 69 T440 88V145H0Z"
          fill="#deebe0"
        />
        <path
          d="M5 137 C58 138 112 95 161 96 C200 96 242 122 294 93 S370 69 444 107V145H0Z"
          fill="#b9d6c5"
        />
        <path
          d="M22 147 C60 132 98 112 140 116 C188 126 209 132 257 115 C300 99 310 85 349 91 Q400 96 445 122V145H0Z"
          fill="#8cb9a6"
        />
        <g fill="#669b87">
          {Array.from({ length: 36 }, (_, i) => (
            <use
              key={i}
              href="#pine"
              transform={
                'translate(' +
                (245 + i * 4) +
                ' ' +
                (127 - 21 * Math.sin(i / 10)) +
                ') scale(' +
                (0.22 + 0.27 * Math.sin(i * 4) ** 2) +
                ')'
              }
            />
          ))}
          <path d="M170 145Q256 120 293 111 T369 111L440 129V145Z" />
        </g>
        <path d="M0 145Q94 111 161 125 T270 145Z" fill="#75a991" />
        <g fill="#3f7f6b">
          <use href="#pine" transform="translate(130 130) scale(.69)" />
          <use href="#pine" transform="translate(140 128) scale(1.28)" />
          <use href="#pine" transform="translate(154 131) scale(.8)" />
          <path d="M30 145 Q113 110 205 145" />
          {[
            [303, 135, 0.85],
            [317, 133, 1.38],
            [332, 135, 0.93],
            [355, 127, 1.6],
            [373, 129, 1.14],
            [392, 130, 0.84],
          ].map(([x, y, s]) => (
            <use key={x} href="#pine" transform={'translate(' + x + ' ' + y + ') scale(' + s + ')'} />
          ))}
          <path d="M240 145 Q330 104 444 137V145Z" />
        </g>
        <path d="M64 145Q115 123 156 132L204 145Z M282 145Q345 106 440 134V145Z" fill="#266751" />
        <g stroke="#bfd1c6" strokeLinecap="round">
          <path d="M82 64h54m-33-5h19m205-22h47m-63 6h37m-175-4h18" />
        </g>
      </g>
      <use href="#bird" transform="translate(184 30) scale(.76) rotate(14)" />
      <use href="#bird" transform="translate(208 20) rotate(-4)" />
      <use href="#bird" transform="translate(212 42) scale(.57) rotate(-10)" />
    </svg>
  )
}
