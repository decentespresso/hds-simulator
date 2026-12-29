function saveScaleSetting(key, amount) {
  if (key === 'pour' && drsScaleGuideMode() !== 'free') throw Error('Select a free pour-over in the simulator first.');
  if (!Number.isFinite(amount) || amount < 1 || amount > 100 || !Number.isInteger(amount*2))
    throw Error('Use 1 to 100 g in 0.5 g steps.');
  return transport.send(6,[Number(key === 'espresso'),amount*10]);
}
