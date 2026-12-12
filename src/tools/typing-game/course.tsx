// 見本の進み具合を示すコース。背景は固定し、確定した位置にだけ猫を動かす。
const landscape = (
  <svg class="tg-landscape" viewBox="0 0 560 108" preserveAspectRatio="xMidYMax slice">
    <defs>
      <linearGradient id="tg-sky" x2="0" y2="1">
        <stop stop-color="light-dark(#5eafff, #272658)" />
        <stop offset=".55" stop-color="light-dark(#a5e4ff, #6667b4)" />
        <stop offset="1" stop-color="light-dark(#fff4cf, #ffa987)" />
      </linearGradient>
      <linearGradient id="tg-lake" x2="0" y2="1">
        <stop stop-color="light-dark(#99e2fb, #ac8ac4)" />
        <stop offset="1" stop-color="light-dark(#49ade1, #565fc0)" />
      </linearGradient>
      <g id="tg-cloud">
        <path
          fill="light-dark(#c8eaff, #6862a4)"
          d="M0 18h6v-3h5v-4h9v-4h5V3h4V0h13v3h4v4h3v5h8v-2h9v3h5v4h9v3H0z"
        />
        <path
          fill="light-dark(#fffdf6, #9186c5)"
          d="M2 17h5v-3h5v-4h8V6h5V2h4V0h13v3h4v4h2v5h-6v-2h-7v3h-4v2H17v2zm51-3h5v-4h8v3h4v3H53z"
        />
        <path fill="light-dark(#fffdf6, #9186c5)" d="M-12 19h9v1h-9zm96 0h14v1H84zM7 23h25v1H7z" />
      </g>
      <g id="tg-town">
        <path d="M0 20v-8h4V7h8v7h5V9h5V2h2V0h6v2h2v11h4v-3h8v4h2V6h2V3h7v3h4v12h2V8h9v4h4V9h3V6h9v8h6v-4h5v3h3v7z" />
        <path
          fill="light-dark(#e2faff, #ffce92)"
          d="M6 9h4v1H6zm18-6h2v6h-2zm4 1h2v2h-2zm21 3h7v1h-7zm0 3h4v1h-4zm14 1h2v3h-2zm16-3h4v1h-4z"
        />
      </g>
      <g id="tg-car">
        <path fill="#40476f" d="M2 1h5V0h6v1h10V0h6v1h4v7H2zM0 6h35v1H0z" />
        <path fill="light-dark(#fff4d9, #f2ced1)" d="M1 2h33v5H1z" />
        <path fill="light-dark(#ed5242, #e85c62)" d="M1 2h33v1H1zm0 4h33v1H1z" />
        <path
          fill="light-dark(#395279, #fff49c)"
          d="M2 3h3v2H2zm5 0h2v3H7zm4 0h4v2h-4zm5 0h4v2h-4zm5 0h4v2h-4zm6 0h2v3h-2zm4 0h2v2h-2z"
        />
      </g>
      <pattern id="tg-bridge" width="24" height="16" patternUnits="userSpaceOnUse" y="68">
        <path fill="light-dark(#5783ac, #383565)" d="M0 0h24v3h-4v2h-2v3h-2v7H9V8H7V5H5V3H0z" />
        <path fill="light-dark(#88b2c8, #545181)" d="M0 1h24v1H0zm9 5h3v9H9z" />
      </pattern>
      <pattern id="tg-grass" width="74" height="24" patternUnits="userSpaceOnUse" y="84">
        <path
          fill="light-dark(#298c88, #234767)"
          d="M0 16V5h4V2h5V0h6v3h5v4h4V5h6v3h9v2h16V5h7v2h3V4h9v12z"
        />
        <path
          fill="light-dark(#50b977, #27707d)"
          d="M0 6h4V3h5V1h5v2h3v2h-6v3H7v3h9V8h7v2h4V7h4v2h3v3h9v-2h8v2h7V8h5v2h3V6h8v10H0z"
        />
        <path
          fill="light-dark(#a4da58, #449681)"
          d="M0 12h3V9h2v3h4v-1h7v2h12v-2h2v2h6v-3h2v2h6v1h8v-2h3v2h9V9h2v3h3v-2h2v2h3v4H0z"
        />
        <path fill="#ffdc58" d="M2 8h2v2H2zm28 1h2v2h-2zm20 2h2v2h-2z" />
        <path fill="#fff7dd" d="M6 7h2v2H6zm16 4h2v2h-2zm40-1h2v2h-2z" />
        <path fill="light-dark(#566c59, #272442)" d="M0 15h74v9H0z" />
        <path fill="light-dark(#f5ce83, #827497)" d="M0 16h74v4H0z" />
        <path
          fill="light-dark(#d39a65, #5a507f)"
          d="M0 20h74v4H0zm4-3h4v1H4zm25 1h7v1h-7zm24-1h3v1h-3zm10 1h4v1h-4z"
        />
        <path
          fill="light-dark(#ad795a, #3b365f)"
          d="M0 21h6v2h6v-2h9v1h8v-1h17v2h5v-2h9v1h5v-1h9v3H0z"
        />
      </pattern>
    </defs>

    {/* 空と雲 */}
    <path fill="url(#tg-sky)" d="M0 0h560v72H0z" />
    <g fill="light-dark(#fff8c4, #fff1cb)">
      <path opacity=".25" d="M337 8h22v4h6v6h4v21h-4v6h-6v4h-22v-4h-6v-6h-4V18h4v-6h6z" />
      <path d="M342 15h12v2h4v3h2v4h2v10h-2v4h-3v2h-3v2h-12v-2h-4v-3h-2v-3h-2V24h2v-4h2v-3h4z" />
    </g>
    <path
      fill="light-dark(transparent, #fff6bb)"
      d="M45 8h1v4h-1zm-1 1h3v1h-3zm148 14h1v4h-1zm-1 1h3v1h-3zm108-12h1v4h-1zm-1 1h3v1h-3zm121 7h1v4h-1zm-1 1h3v1h-3zM151 9h1v1h-1zm19 28h1v1h-1zm94-29h1v1h-1zm118 22h1v1h-1zm86-22h1v1h-1zm55 24h1v1h-1z"
    />
    <use href="#tg-cloud" x="-24" y="8" />
    <use href="#tg-cloud" x="54" y="34" />
    <use href="#tg-cloud" transform="translate(107 11) scale(.55)" />
    <use href="#tg-cloud" transform="translate(290 27) scale(.45)" />
    <use href="#tg-cloud" transform="translate(362 28) scale(.83)" />
    <use href="#tg-cloud" transform="translate(450 9) scale(1.4)" />
    <path
      fill="light-dark(#f6feff, #f8c7cf)"
      d="M0 45h38v2H0zm132-9h36v2h-36zm44 0h6v1h-6zm132 5h34v2h-34zm49-3h17v1h-17zm72 9h45v2h-45z"
    />
    <path
      fill="light-dark(#4075b1, #393968)"
      d="M206 14h3v1h2v1h2v-2h3v1h-2v2h-2v1h-1v-1h-2v-1h-3zm15 7h2v1h2v1h1v-2h3v1h-2v2h-3v-1h-3zm-24 4h3v1h2v-1h2v1h-1v1h-3v-1h-3z"
    />

    {/* 雪の峰と湖畔の街 */}
    <path
      fill="light-dark(#98c5ed, #7772af)"
      d="M0 38h32v5h14v6h27v-3h15v-3h10v6h15v4h30v-3h12v-5h9v-3h10v4h11v4h14v3h92v-4h9v-3h13v-3h7v3h10v4h12v4h22v-4h13v-4h11v-4h18v4h12v3h33v-7h24V36h36v6h49v28H0z"
    />
    <path
      fill="light-dark(#739fdf, #484c91)"
      d="M141 65h25v-3h19v-3h11v-3h10v-3h8v-3h7v-4h7v-4h6v-4h5v-4h5v-4h5v-3h16v4h4v4h5v4h6v4h5v4h8v4h8v3h12v3h9v3h15v3h22v6H141z"
    />
    <path
      fill="light-dark(#a2c1f4, #6f6bbc)"
      d="M178 64h17v-3h13v-3h9v-4h8v-4h7v-5h7v-5h6v-6h7v-4h5v9h-5v6h-5v5h-5v3h-7v4h-7v4h-14v4h-36zm79-20h3v9h-3zm-6 10h3v5h-3z"
    />
    <path
      fill="light-dark(#fffdfa, #f3dffc)"
      d="M221 46h7v-4h6v-4h5v-4h5v-4h5v-3h16v4h4v4h5v4h6v4h5v4h-6v-3h-6v-3h-6v-3h-3v6h-3v-3h-3v-5h-4v3h-5v5h-4v-3h-3v4h-4v4h-5v-5h-3v2z"
    />
    <path
      fill="light-dark(#538fbc, #393e79)"
      d="M0 52h57v6h31v5h42v-3h26v-4h24v3h24v4h20v3h52v-3h31v-4h16v3h17v-6h21v-4h22v-3h15v6h26v-4h10v-4h34v-7h22v4h70v27H0z"
    />
    <g fill="light-dark(#689ece, #45457d)">
      <use href="#tg-town" x="33" y="49" />
      <use href="#tg-town" transform="translate(298 60) scale(.55)" />
      <use href="#tg-town" x="428" y="43" />
    </g>
    <g fill="light-dark(#406f9e, #292f5e)">
      <use href="#tg-town" x="-14" y="61" />
      <use href="#tg-town" x="86" y="58" />
      <use href="#tg-town" x="449" y="54" />
      <use href="#tg-town" x="522" y="46" />
    </g>
    <path fill="url(#tg-lake)" d="M180 68h289v28H180z" />
    <path
      fill="light-dark(#e0fbff, #ffdad1)"
      d="M217 71h24v1h-24zm34 3h13v1h-13zm-26 6h18v1h-18zm-28-4h12v1h-12zm91 3h15v1h-15zm37-6h29v1h-29zm12 3h31v1h-31zm-8 3h19v2h-19zm26 1h8v1h-8zm16-9h35v1h-35zm12 7h9v1h-9z"
    />
    <path
      fill="light-dark(#38778f, #313366)"
      d="M0 68h112v2h22v-4h29v3h19v3h17v3h20v2H0zm387 9h29v-4h9v-4h13v-4h34v-4h31v-5h57v25H387z"
    />

    {/* 鉄橋と電車、手前の草地 */}
    <path fill="url(#tg-bridge)" d="M265 68h220v15H265z" />
    <g transform="translate(296 60)">
      <use href="#tg-car" />
      <use href="#tg-car" x="35" />
      <use href="#tg-car" x="70" />
    </g>
    <path
      fill="light-dark(#266b77, #1d2954)"
      d="M0 66h21v4h23v5h26v-3h28v5h55v-3h22v4h14v3h37v-2h20v-2h11v-4h10v-6h15v6h9v5h8v5h121v-5h13v-5h9v-5h19v4h23v4h18v-6h15v-5h30v-6h13v38H0z"
    />
    <path
      fill="light-dark(#409d87, #245170)"
      d="M0 78h25v5h26v-3h42v-3h14v4h26v3h49v-2h10v4h24v-3h22v3h16v-6h11v-4h11v4h8v4h25v2h67v-4h20v4h21v-4h26v-6h14v3h27v-5h25v4h15v-5h10v-4h26v26H0z"
    />
    <path fill="url(#tg-grass)" d="M0 84h560v24H0z" />
  </svg>
);

const flag = (
  <svg class="tg-flag" viewBox="0 0 19 25">
    <path fill="#273051" d="M1 1h1V0h2v1h1v2h13v12H5v-1H4v9h2v2H0v-2h2V4H1z" />
    <path fill="#ffcf54" d="M2 1h2v2H2z" />
    <path fill="#fff" d="M4 4h3v3H4zm6 0h3v3h-3zM7 7h3v3H7zm6 0h3v3h-3zm-9 3h3v3H4zm6 0h3v3h-3z" />
  </svg>
);

const cat = (
  <svg class="tg-cat" viewBox="0 0 34 26">
    <path
      fill="#1b234b"
      d="M13 2h2v1h2v2h2v1h4V5h2V3h2V2h2v7h2v3h1v5h-2v2h-3v3h2v3h-6v-2h-6v2h-6v-2H9v-3H5v-1H3v-2H1v-5h1v-1h3v1h1v3h2v1h3v-2h1v-4h1z"
    />
    <path fill="#c9d8f5" d="M3 13h1v3h2v1h6v-2h5v3h7v3h1v2h-1v-2h-9v2h-2v-2h-2v-3H5v-1H3z" />
    <path
      fill="#fffdf7"
      d="M14 15h2v3h9v4h2v1h-3v-2h-9v2h-2v-2h-2v-3h1v-2h2zM15 4h1v2h2v1h7V6h1V5h1V4h1v6h1v2h1v4h-2v1h-9v-1h-3v-1h-2v-4h1z"
    />
    <path fill="#ffa1a1" d="M16 6h1v2h-1zm10 0h1v2h-1zm-8 7h3v1h-3zm10 0h2v1h-2z" />
    <path fill="#1b234b" d="M21 10h2v3h-2zm6 0h2v3h-2zm-3 3h2v1h-2z" />
    <path fill="#992e41" d="M1 7h6v1h4v2h4v5h2v1h3v1h6v2h-9v-1h-3v-2h-2v-3H9v-1H4v-2H1z" />
    <path
      fill="#ff563d"
      d="M1 6h5v1h3v1h2v2h3v4h2v1h2v1h3v1h5v1h-9v-1h-2v-1h-2v-3h-2v-2H8v-1H4V9H1l2-2H1z"
    />
    <path fill="#ffb151" d="M5 7h2v1H5zm10 8h2v1h-2zm3 1h3v1h-3z" />
  </svg>
);

export function Course({
  done,
  total,
  message,
}: {
  done: number;
  total: number;
  message?: string;
}) {
  return (
    <div class="tg-course" aria-hidden="true">
      {landscape}
      {flag}
      <div class="tg-track">
        <div class="tg-runner" style={{ left: `${total ? (done / total) * 100 : 0}%` }}>
          <div key={done} class={done ? 'tg-step' : undefined}>
            {cat}
          </div>
          {message && <span class="tg-speech">{message}</span>}
        </div>
      </div>
    </div>
  );
}
