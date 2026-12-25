// Pictures drawn as SVG: the campus path with solar street lights (sign-in page) and the strip on the dashboard.
// The colours come from styles.css (.art), so the light theme shows early evening and the dark theme shows night.
const ART = (() => {
  // The campus lamp (LCS-XY, 80 W form): foot at 0,0, about 650 high, seen from below. The panel lies tilted on a dark pole:
  // LED blocks under the raised end (left), solar panel, controller and battery box at the pole, solar panel at the low end.
  const xy = (u, v, dy = 0) => [Math.round(170 - 342 * u - v * (44 + 6 * u)), Math.round(-500 - 135 * u + v * (36 + 2 * u)) + dy];
  const at = (u, v, dy) => xy(u, v, dy).join(' ');   // u from the low to the raised end, v from the back to the front edge
  const part = (u1, u2, v1, v2) => `M${at(u1, v1)}L${at(u2, v1)}L${at(u2, v2)}L${at(u1, v2)}z`;
  const line = (u1, v1, u2, v2) => `M${at(u1, v1)}L${at(u2, v2)}`;
  const cells = (u1, u2) => `<path d="${part(u1, u2, .1, .9)}" fill="var(--a-panel)"/><path d="${line(u1, .5, u2, .5)}${[1, 2].map(n => line(u1 + (u2 - u1) * n / 3, .1, u1 + (u2 - u1) * n / 3, .9)).join('')}" stroke="var(--a-panel-line)" stroke-width="2"/>`;
  const blocks = [0, 1, 2].map(n => .7 + n * .089);
  const lampDefs = `<defs>
    <linearGradient id="art-beam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--a-glow)" stop-opacity=".5"/><stop offset="1" stop-color="var(--a-glow)" stop-opacity=".04"/></linearGradient>
    <g id="art-light"><path d="M${at(.97, 1)}L${at(.69, 1)}L50 0H-350z" fill="url(#art-beam)"/><ellipse cx="-150" cy="2" rx="202" ry="22" fill="var(--a-glow)" opacity=".4"/></g>
    <g id="art-lamp">
      <path d="M0 0V-500" stroke="var(--a-pole)" stroke-width="17"/><path d="M5 0V-500" stroke="var(--a-pole-shade)" stroke-width="7"/><path d="M-24 0h48l-7-16h-34z" fill="var(--a-pole-shade)"/>
      <path d="${[.08, .24, .4, .56, .72, .88].map(v => { const [x, y] = xy(1.01, v); return `M${x} ${y}l-7-27`; }).join('')}" stroke="var(--a-rim)" stroke-width="2"/>
      <path d="${part(0, 1, 0, 1)}" fill="var(--a-body)"/>${cells(.03, .16)}${cells(.51, .68)}
      <path d="${part(.69, .97, .06, .94)}" fill="var(--a-rim)"/><path d="${blocks.map(u => part(u, u + .072, .12, .88)).join('')}" fill="var(--a-bulb)"/>
      <path d="${blocks.map(u => line(u, .5, u + .072, .5) + line(u + .036, .12, u + .036, .88)).join('')}" stroke="var(--a-rim)" stroke-width="1.200"/>
      <path d="${line(0, 1, 1, 1)}" stroke="var(--a-rim)" stroke-width="4"/>
      <path d="M${at(.5, .04)}L${at(.13, .04)}L${at(.18, .9)}L${at(.2, 1, 8)}Q${at(.24, 1, 20)} ${at(.31, 1, 20)}L${at(.42, 1, 12)}L${at(.5, 1)}z" fill="var(--a-box)"/><path d="M${at(.36, .1)}Q${at(.3, .7)} ${at(.21, .92, 4)}M${at(.49, .1)}L${at(.49, .95)}" fill="none" stroke="var(--a-box-line)" stroke-width="2.500"/>
      <path d="${line(0, 0, 1, 0)}" stroke="var(--a-edge)" stroke-width="9"/><path d="${line(1, 0, 1, 1)}${line(0, 0, 0, 1)}" stroke="var(--a-cap)" stroke-width="13" stroke-linecap="round"/>
      <circle cx="-12" cy="-524" r="21" fill="var(--a-cap)"/><path d="M-14-532q14-10 28 0v92h-28z" fill="var(--a-pole)"/><path d="M4-534q6 0 10 3v91H4z" fill="var(--a-pole-shade)"/><path d="M-14-440h28" stroke="var(--a-cap)" stroke-width="3"/>
      <circle cx="-4" cy="-500" r="3.500" fill="var(--a-rim)"/><circle cx="-4" cy="-464" r="3.500" fill="var(--a-rim)"/><circle cx="-22" cy="-528" r="3.500" fill="var(--a-rim)"/>
    </g></defs>`;
  const lamp = (x, y, s, flip) => { const place = `transform="translate(${x} ${y}) scale(${flip ? -s : s} ${s})"`; return [`<use href="#art-light" ${place}/>`, `<use href="#art-lamp" ${place}/>`]; };
  const lamps = list => { const l = list.map(a => lamp(...a)); return l.map(x => x[0]).join('') + l.map(x => x[1]).join(''); };
  const tree = (x, y, s, c = 'a-tree') => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0 0V-46" stroke="var(--a-trunk)" stroke-width="8"/><path d="M0-138c26 0 42 20 40 42 14 8 16 36-4 46-20 10-52 10-72 0-20-10-18-38-4-46-2-22 14-42 40-42z" fill="var(--${c})"/></g>`;
  const windows = (x, y, n, gap, w, h) => Array.from({ length: n }, (_, i) => `<rect x="${x + i * gap}" y="${y}" width="${w}" height="${h}" rx="1.500"/>`).join('');
  // University hall: a middle part with a stepped gable roof and two long wings. Middle of the foot at 0,0.
  const hall = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})">
    <path d="M-210-74h420V0h-420z" fill="var(--a-wall)"/><path d="M-222-74l18-26h408l18 26z" fill="var(--a-roof)"/>
    <path d="M-62-104H62V0H-62z" fill="var(--a-wall-front)"/><path d="M0-186l84 84H-84z" fill="var(--a-roof)"/><path d="M0-160l52 52H-52z" fill="var(--a-wall-front)"/><path d="M0-206v24" stroke="var(--a-roof)" stroke-width="4" stroke-linecap="round"/>
    <g fill="var(--a-window)">${windows(-196, -56, 6, 22, 11, 20)}${windows(75, -56, 6, 22, 11, 20)}${windows(-196, -26, 6, 22, 11, 16)}${windows(75, -26, 6, 22, 11, 16)}<circle cx="0" cy="-128" r="8"/><path d="M-13 0v-44a13 13 0 0 1 26 0V0z"/></g>
    <path d="M-46-96V0M-28-96V0M28-96V0M46-96V0" stroke="var(--a-wall)" stroke-width="6"/></g>`;
  const cloud = (x, y, s) => `<path transform="translate(${x} ${y}) scale(${s})" d="M-70 0a22 22 0 0 1 4-43 36 36 0 0 1 66-14 28 28 0 0 1 44 18A20 20 0 0 1 72 0z" fill="var(--a-cloud)"/>`;
  const stars = pts => `<g class="art-stars" fill="var(--a-star)">${pts.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</g>`;

  const scene = () => `<svg class="art" viewBox="0 0 800 1000" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">${lampDefs}
    <rect width="800" height="1000" fill="var(--a-sky1)"/><circle cx="236" cy="560" r="470" fill="var(--a-sky2)"/><circle cx="236" cy="560" r="320" fill="var(--a-sky3)"/><circle cx="236" cy="560" r="190" fill="var(--a-sky4)"/><circle cx="236" cy="560" r="62" fill="var(--a-sun)"/>
    ${stars([[90, 90, 3], [210, 170, 2], [330, 70, 2.5], [452, 190, 3], [580, 96, 2], [690, 210, 3], [742, 70, 2], [130, 270, 2], [388, 300, 2]])}
    ${cloud(150, 330, 1)}${cloud(430, 232, .8)}${cloud(330, 455, .6)}
    <path d="M0 690c90-70 190-86 300-40 90-60 210-80 320-30 70-24 130-22 180 0v180H0z" fill="var(--a-hill1)"/><path d="M0 736c120-50 240-44 360-8 140-40 300-44 440 4v80H0z" fill="var(--a-hill2)"/>
    ${tree(120, 772, .9, 'a-tree-far')}${tree(64, 778, 1.100, 'a-tree-far')}${tree(620, 772, .9, 'a-tree-far')}${tree(700, 780, 1.200, 'a-tree-far')}
    ${hall(400, 772, .84)}
    <path d="M0 768h800v232H0z" fill="var(--a-lawn1)"/><path d="M0 852c200-46 560-52 800-8v156H0z" fill="var(--a-lawn2)"/>
    <path d="M389 772h22c18 70 96 140 226 228H120c144-84 246-160 269-228z" fill="var(--a-path)"/><path d="M398 772h4c2 70 8 150 14 228h-52c18-78 32-158 34-228z" fill="var(--a-path-line)"/>
    ${tree(40, 880, 1.500)}${tree(770, 850, 1.250)}
    ${lamps([[322, 818, .25, 1], [490, 824, .27], [228, 884, .48, 1], [606, 968, .98]])}</svg>`;

  const strip = () => `<svg class="art" viewBox="0 0 900 170" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">${lampDefs}
    <circle cx="640" cy="120" r="150" fill="var(--a-sky2)"/><circle cx="640" cy="120" r="96" fill="var(--a-sky3)"/><circle cx="640" cy="120" r="26" fill="var(--a-sun)"/>
    ${stars([[420, 30, 1.600], [520, 52, 1.200], [760, 24, 1.600], [850, 60, 1.200], [330, 66, 1.200]])}${cloud(470, 62, .36)}${cloud(812, 50, .42)}
    <path d="M150 170c120-60 230-66 330-30 110-44 250-50 420-6v36z" fill="var(--a-hill1)"/><path d="M60 170c200-40 330-30 450-16 130-20 260-20 390-6v22z" fill="var(--a-hill2)"/>
    ${tree(470, 158, .3, 'a-tree-far')}${tree(496, 160, .38, 'a-tree-far')}${tree(780, 158, .36, 'a-tree-far')}${hall(640, 158, .42)}
    <path d="M0 170c140-16 420-16 900-14v14z" fill="var(--a-lawn2)"/>
    ${tree(395, 166, .46)}${tree(872, 166, .5)}
    ${lamps([[330, 166, .2], [450, 166, .2], [560, 166, .2], [745, 166, .2], [840, 166, .2]])}</svg>`;
  return { scene, strip };
})();
