import { Briefcase } from '@lucide/solid'
import { defineWebExtension } from '@/sdk/solid'
import { SURFACE } from './items.web.ts'
import { Work } from './surface.solid.tsx'

export default defineWebExtension({
  surfaces: [
    {
      id: SURFACE,
      title: 'Work',
      icon: Briefcase,
      description: 'Approved work in order, what is on hold, ideas and live activity',
      order: 11,
      component: Work,
    },
  ],
  commands: [
    {
      id: 'work.open',
      title: 'Open Work overview',
      opens: true,
      run: (context) => context.showSurface(SURFACE),
    },
  ],
})
