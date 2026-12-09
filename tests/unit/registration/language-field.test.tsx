import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { LanguageField } from '@/components/artist/language-field'
import type { LanguageCode } from '@/lib/languages'

function LanguageFieldHarness() {
  const [value, setValue] = useState<LanguageCode[]>([])
  return <LanguageField value={value} onChange={setValue} />
}

describe('language field', () => {
  it('uses the fixed selector dialog and keeps multi-select open while choosing', () => {
    render(<LanguageFieldHarness />)
    fireEvent.click(screen.getByRole('button', { name: 'Select languages' }))

    const dialog = screen.getByRole('dialog', { name: 'Choose languages' })
    const swedish = screen.getByRole('checkbox', { name: /Swedish/ })
    expect(swedish).not.toBeChecked()

    fireEvent.click(swedish)

    expect(swedish).toBeChecked()
    expect(dialog).toBeInTheDocument()
  })
})
