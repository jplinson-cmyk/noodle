import { setAppearance, useAppearance } from '../../app/theme.ts'
import { RadioGroup } from '../../ui/index.ts'
import { SettingsPage } from './parts.tsx'

export default function Appearance() {
  return (
    <SettingsPage title="Light or dark" text="This is remembered on this device only.">
      <RadioGroup label="Appearance" hideLabel options={{ light: 'Light', dark: 'Dark', system: 'Same as device' }} value={useAppearance()} onChange={setAppearance} />
    </SettingsPage>
  )
}
