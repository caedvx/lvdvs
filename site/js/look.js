export const LOOKS = { imperial: 'Imperial', caedvx: 'Caedvx', classic: 'Classic' };
let current = 'imperial';

export const pieceSrc = piece => `looks/${current}/${piece}.svg`;

export function setLook(name) {
  current = name in LOOKS ? name : 'imperial';
  document.documentElement.dataset.look = current;
  return Promise.all(['w', 'b'].flatMap(c => [...'KQRBNP'].map(p => {
    const img = new Image();
    img.src = pieceSrc(c + p);
    return img.decode().catch(() => {});
  })));
}
