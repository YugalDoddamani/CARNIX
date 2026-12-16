const patterns = {
  '0':'nnnwwnwnn','1':'wnnwnnnnw','2':'nnwwnnnnw','3':'wnwwnnnnn','4':'nnnwwnnnw','5':'wnnwwnnnn','6':'nnwwwnnnn','7':'nnnwnnwnw','8':'wnnwnnwnn','9':'nnwwnnwnn',
  A:'wnnnnwnnw',B:'nnwnnwnnw',C:'wnwnnwnnn',D:'nnnnwwnnw',E:'wnnnwwnnn',F:'nnwnwwnnn',G:'nnnnnwwnw',H:'wnnnnwwnn',I:'nnwnnwwnn',J:'nnnnwwwnn',
  K:'wnnnnnnww',L:'nnwnnnnww',M:'wnwnnnnwn',N:'nnnnwnnww',O:'wnnnwnnwn',P:'nnwnwnnwn',Q:'nnnnnnwww',R:'wnnnnnwwn',S:'nnwnnnwwn',T:'nnnnwnwwn',
  U:'wwnnnnnnw',V:'nwwnnnnnw',W:'wwwnnnnnn',X:'nwnnwnnnw',Y:'wwnnwnnnn',Z:'nwwnwnnnn',
  '-':'nwnnnnwnw','.':'wwnnnnwnn',' ':'nwwnnnwnn','$':'nwnwnwnnn','/':'nwnwnnnwn','+':'nwnnnwnwn','%':'nnnwnwnwn','*':'nwnnwnwnn',
};

export function barcode39Svg(value) {
  const code = `*${String(value).toUpperCase()}*`;
  if ([...code].some(char => !patterns[char])) throw new Error('This code cannot be printed as a Code 39 barcode.');
  const narrow = 2;
  const wide = 5;
  let x = 0;
  const bars = [];
  [...code].forEach((char, charIndex) => {
    [...patterns[char]].forEach((unit, index) => {
      const width = unit === 'w' ? wide : narrow;
      if (index % 2 === 0) bars.push(`<rect x="${x}" y="0" width="${width}" height="58"/>`);
      x += width;
    });
    if (charIndex < code.length - 1) x += narrow;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x} 82" role="img" aria-label="Barcode ${code}"><g fill="#111">${bars.join('')}</g><text x="${x/2}" y="77" text-anchor="middle" font-family="monospace" font-size="14">${code}</text></svg>`;
}
