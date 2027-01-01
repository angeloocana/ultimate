import { expect, it, vi } from 'vitest'
import { rendered } from '../../web/src/sdk/resume.ts'

// The reload cover stores the page's markup in sessionStorage; another project's rows must not stay there.
it('leaves private elements out of the stored reload cover', () => {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  const app = Object.assign(document.createElement('div'), {
    id: 'app',
    innerHTML:
      '<p>own row</p><ul><li data-private>SYNTHETIC row <b>of another project</b></li></ul>',
  })
  const outside = Object.assign(document.createElement('p'), { textContent: 'SYNTHETIC popover' })
  outside.dataset.private = ''
  document.body.append(app, outside)
  rendered()
  window.dispatchEvent(new Event('pagehide'))
  const stored = sessionStorage.getItem('ultimate.resume')
  expect(stored).toContain('own row')
  expect(stored).not.toContain('SYNTHETIC')
  expect(app.textContent).toContain('SYNTHETIC row')
  app.remove()
  outside.remove()
})
