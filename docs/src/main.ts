import { Home } from './Layer/Home.ts';


// Bootstrap the app — create the first layer and render it into the body
const home = new Home();
home.render(document.body);

// Every render of every page and component arrives here, via the shared Envoy
let renders = 0;
home.envoy.addEventListener('render', () => {
  ++renders;
  console.log('[Envoy] A layer rendered');

  const events = document.querySelector('#events');
  if (events) {
    events.textContent = `render events: ${renders}`;
  }
});
