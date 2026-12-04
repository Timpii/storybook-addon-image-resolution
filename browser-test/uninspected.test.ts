// countUninspected: image content v1 skips, counted cheaply so the panel can say why
// an image has no row.
import { describe, expect, it } from 'vitest';
import { countUninspected } from '../src/measurement/uninspected.ts';
import { fixture, mount } from './helpers.ts';

describe('countUninspected', () => {
  it('counts images in open shadow roots (nested too), frames, posters and SVG images', async () => {
    const first = await mount(`<img src="${fixture('r400.png')}">`);
    const root = first.parentElement;
    if (!root) {
      throw new Error('No host.');
    }
    // A component with two images and a nested component with one more.
    const outer = document.createElement('div');
    const outerShadow = outer.attachShadow({ mode: 'open' });
    outerShadow.innerHTML = `<img src="${fixture('r400.png')}"><img src="${fixture('r800.png')}"><span></span>`;
    const inner = document.createElement('div');
    inner.attachShadow({ mode: 'open' }).innerHTML = `<img src="${fixture('r400.png')}">`;
    outerShadow.append(inner);
    // A component without images, and a closed one: neither counts.
    const empty = document.createElement('div');
    empty.attachShadow({ mode: 'open' }).innerHTML = '<p>text</p>';
    const closed = document.createElement('div');
    closed.attachShadow({
      mode: 'closed',
    }).innerHTML = `<img src="${fixture('r400.png')}">`;
    root.append(outer, empty, closed);
    root.insertAdjacentHTML(
      'beforeend',
      `<iframe title="x" src="about:blank"></iframe>
       <video poster="${fixture('r400.png')}"></video><video></video>
       <svg width="10" height="10"><image href="${fixture('r400.png')}" width="10" height="10"></image></svg>
       <input type="IMAGE" alt="go" src="${fixture('r400.png')}">`,
    );
    expect(countUninspected(root)).toEqual({
      frames: 1,
      imageInputs: 1,
      shadowHosts: 2,
      shadowImages: 3,
      svgImages: 1,
      videoPosters: 1,
    });
  });

  it('counts nothing for plain images', async () => {
    const image = await mount(`<img src="${fixture('r400.png')}">`);
    expect(countUninspected(image.parentElement ?? document)).toEqual({
      frames: 0,
      imageInputs: 0,
      shadowHosts: 0,
      shadowImages: 0,
      svgImages: 0,
      videoPosters: 0,
    });
  });
});
