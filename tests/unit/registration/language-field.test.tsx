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

  it('offers around 60 languages and finds one by English, own or Norwegian name', () => {
    render(<LanguageFieldHarness />)
    fireEvent.click(screen.getByRole('button', { name: 'Select languages' }))
    expect(screen.getAllByRole('checkbox').length).toBeGreaterThanOrEqual(50)

    const search = screen.getByRole('searchbox', { name: 'Search for a language' })
    fireEvent.change(search, { target: { value: 'tyrk' } })
    expect(screen.getAllByRole('checkbox').map((box) => box.textContent)).toEqual(['TurkishTürkçe'])

    fireEvent.change(search, { target: { value: 'español' } })
    expect(screen.getByRole('checkbox', { name: /Spanish/ })).toBeInTheDocument()

    fireEvent.change(search, { target: { value: 'klingon' } })
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    expect(screen.getByText(/No language matches/)).toBeInTheDocument()
  })

  it('lists the chosen languages first the next time it opens', () => {
    render(<LanguageFieldHarness />)
    fireEvent.click(screen.getByRole('button', { name: 'Select languages' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Arabic/ }))
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })

    fireEvent.click(screen.getByRole('button', { name: /Language: Arabic/ }))
    expect(screen.getAllByRole('checkbox')[0]).toHaveTextContent('Arabic')
  })
})
