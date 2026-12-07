export const definitions = `<svg width="0" height="0" style="position: absolute" aria-hidden="true">
<defs>
<radialGradient id="bbGold" cx="35%" cy="30%" r="75%"><stop offset="0" style="stop-color: #fff4c2"></stop><stop offset=".45" style="stop-color: #f2c14e"></stop><stop offset="1" style="stop-color: #a8730f"></stop></radialGradient>
<linearGradient id="bbLeather" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color: #a8723f"></stop><stop offset="1" style="stop-color: #573419"></stop></linearGradient>
<radialGradient id="bbMouth" cx="50%" cy="40%" r="60%"><stop offset="0" style="stop-color: #2e1d10"></stop><stop offset="1" style="stop-color: #100804"></stop></radialGradient>
</defs>
</svg>`;
export const cornerArt = `<svg width="34" height="34" viewBox="0 0 32 32" aria-hidden="true">
<path d="M10 16 C5.5 20 6 28 11 29.6 C14 30.6 18 30.6 21 29.6 C26 28 26.5 20 22 16 Z" fill="url(#bbLeather)" stroke="#2c1a0c" class="sw1"></path>
<path d="M11 14.5 L21 14.5 L22.4 17.4 L9.6 17.4 Z" fill="#4a2c15"></path>
<path d="M10.5 15 C11.5 11.6 14 12.6 16 13.4 C18 12.6 20.5 11.6 21.5 15 Z" fill="#8b5a30" stroke="#2c1a0c" class="sw1"></path>
<circle cx="16" cy="23.5" r="2.6" fill="none" stroke="#e3b55a" class="sw1"></circle>
<g class="bob"><circle cx="16" cy="6.4" r="4.6" fill="url(#bbGold)" stroke="#7a520c" class="sw1"></circle><path d="M13.6 4.8 a3 3 0 0 1 2.2 -1.4" fill="none" stroke="#fff" class="sw1 round glint"></path></g>
</svg>`;
export const sackArt = `<svg class="bribe-sack" viewBox="0 0 240 240" aria-hidden="true">
<ellipse cx="120" cy="226" rx="84" ry="9" fill="#2a1a0c" opacity=".3"></ellipse>
<path d="M66 100 C34 128 28 196 62 216 C88 230 152 230 178 216 C212 196 206 128 174 100 Z" fill="url(#bbLeather)" stroke="#3b2312" class="sw3"></path>
<path d="M76 128 C63 150 63 184 78 204" fill="none" stroke="#d29c62" opacity=".45" class="sw4 round"></path>
<path d="M120 122 C118 156 118 192 120 224" fill="none" stroke="#ecc892" opacity=".5" class="stitch"></path>
<circle cx="120" cy="172" r="23" fill="#6e4423" stroke="#3b2312" class="sw2"></circle>
<circle cx="120" cy="172" r="16" fill="none" stroke="#e3b55a" class="sw2"></circle>
<text x="120" y="181" fill="#e3b55a" style="font-family: 'Quest Fell', Georgia, serif; font-size: 24px; text-anchor: middle">€</text>
<path d="M70 100 C100 112 140 112 170 100 L174 112 C140 126 100 126 66 112 Z" fill="#4a2c15"></path>
<path d="M172 108 C198 118 202 142 188 162" fill="none" stroke="#c9a46a" class="sw3 round"></path>
<path d="M188 162 l-6 18 M188 162 l0 20 M188 162 l6 18" fill="none" stroke="#c9a46a" class="sw2 round"></path>
<circle cx="188" cy="162" r="4.5" fill="#c9a46a"></circle>
<g class="mouth">
<path d="M46 86 C58 68 90 63 120 63 C150 63 182 68 194 86 C188 102 160 110 120 110 C80 110 52 102 46 86 Z" fill="#8b5a30" stroke="#3b2312" class="sw3"></path>
<path d="M58 80 C80 70 160 70 182 80" fill="none" stroke="#c8925a" opacity=".55" class="sw2 round"></path>
<ellipse cx="120" cy="88" rx="58" ry="15" fill="url(#bbMouth)"></ellipse>
<ellipse cx="102" cy="93" rx="11" ry="3.6" fill="#d9a43a"></ellipse>
<ellipse cx="128" cy="95" rx="9" ry="3" fill="#c48f2a"></ellipse>
<ellipse cx="120" cy="88" rx="58" ry="15" fill="#ffd76a" class="glow"></ellipse>
</g>
</svg>`;
export const coinArt = `<svg aria-hidden="true" viewBox="0 0 84 84">
<circle cx="42" cy="45" r="37" fill="#7a520c"></circle>
<circle cx="42" cy="41" r="37" fill="url(#bbGold)"></circle>
<circle cx="42" cy="41" r="33.5" fill="none" stroke="#fff1b8" class="dots"></circle>
<circle cx="42" cy="41" r="29" fill="none" stroke="#9a6a12" class="sw2"></circle>
<text x="42" y="48" fill="#7a520c" style="font-family: 'Quest Fell SC', Georgia, serif; font-size: 25px; text-anchor: middle">10</text>
<text x="42" y="63" fill="#8a5d10" style="font-family: 'Quest Fell', Georgia, serif; font-size: 13px; text-anchor: middle">€</text>
<path d="M19 30 a25 25 0 0 1 16 -14" fill="none" stroke="#fff" class="sw3 round glint"></path>
</svg>`;
const smallCoin = `<svg width="36" height="36" viewBox="0 0 32 32" aria-hidden="true" style="flex-shrink: 0"><g class="spin"><circle cx="16" cy="17" r="13" fill="#7a520c"></circle><circle cx="16" cy="15.5" r="13" fill="url(#bbGold)"></circle><circle cx="16" cy="15.5" r="9.5" fill="none" stroke="#9a6a12" class="sw1"></circle></g></svg>`;

export function coin() {
  const art = document.createElement("span");
  art.className = "bribe-art";
  art.innerHTML = smallCoin;
  return art;
}
