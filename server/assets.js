import { resolve } from 'node:path'
import * as icons from 'lucide'

const names = [
  'Bell',
  'BellRing',
  'Radio',
  'Trophy',
  'UserRound',
  'LogOut',
  'MessagesSquare',
  'MessageCircle',
  'Mic',
  'Send',
  'Target',
  'Timer',
  'ChartNoAxesColumn',
  'ChevronsDown',
  'X',
  'CircleHelp',
  'MapPin',
  'Volume2',
  'Activity',
  'List',
  'Table2',
  'Bot',
  'ChevronDown',
  'CircleCheck',
  'LockKeyhole',
  'AudioLines',
  'Clock3',
  'WifiOff',
  'ClipboardList',
  'Flame',
  'Zap',
  'Info',
  'ChevronRight',
  'ShieldCheck',
  'History',
  'Trash2',
]

export function assets(app) {
  const symbols = names.map((name) => {
    const shapes = icons[name].map(([tag, attrs]) => {
      const properties = Object.entries(attrs)
        .map(([key, val]) => key + '="' + val + '"')
        .join(' ')
      return `<${tag} ${properties}/>`
    })
    return `<symbol id="${name}" viewBox="0 0 24 24">${shapes.join('')}</symbol>`
  })
  app.get('/icons.svg', (req, res) =>
    res.type('svg').send(`<svg xmlns="http://www.w3.org/2000/svg">${symbols.join('')}</svg>`),
  )
  app.get('/inter.woff2', (req, res) =>
    res.sendFile(resolve('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')),
  )
  for (const id of ['in', 'au'])
    app.get('/' + id + '.svg', (req, res) =>
      res.sendFile(resolve('node_modules/flag-icons/flags/4x3/' + id + '.svg')),
    )
}
