// Rules a caller needs that the route table cannot show. Both doc generators add them to the module pages.
const notes = {
  Wallet: "`sendTokenAsync` needs `fromProvider` and `toProvider`, each as `{ value: 'SolanaOASIS' }`. Sending from one chain to another needs a Wizard account.",
  Bridge: 'Creating a bridge order (`createOrder`, `createPrivateOrder`) needs a Wizard account.'
};

const withNotes = (moduleName, content) =>
  notes[moduleName] ? content.replace('\n## Methods\n', () => `\n> ${notes[moduleName]}\n\n## Methods\n`) : content;

module.exports = { withNotes };
