import { defineWebExtension, provide } from '@/sdk/solid'
import { ProjectSwitch } from '../sidebar/ui.solid.tsx'
import { OpeningBar } from './list.solid.tsx'
import { PhoneSwitch } from './phone.solid.tsx'
import { Rail } from './rail.solid.tsx'

import { PhoneButton, Picker, pickerDialog } from './picker.solid.tsx'

export default defineWebExtension({
  slots: {
    'shell.rail': Rail,
    overlay: [OpeningBar, Picker],
    'titlebar.right': [{ component: PhoneButton, phone: true }],
  },
  provides: [provide(ProjectSwitch, PhoneSwitch)],
  commands: [
    {
      id: 'projects.go',
      title: 'Go to project…',
      run: (context) => context.open(pickerDialog),
    },
  ],
})
