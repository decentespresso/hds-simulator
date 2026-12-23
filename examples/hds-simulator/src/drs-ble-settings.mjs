function saveScaleSetting(key, amount) {
  const value = Math.round(amount * 10);
  return key === 'ratio' ? transport.send(7, [Number($('enabled').checked), value]) :
    transport.send(6, [Number(key === 'espresso'), value & 255, value >> 8]);
}

function espressoTargetForm() {
  return `<form id="targetForm">${number('ratio','Espresso ratio','',1,4)}
    <label>Target<input type="checkbox" id="enabled"></label><button>Save</button></form>`;
}
