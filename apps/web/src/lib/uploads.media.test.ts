// VIDEOS EN LA BIBLIOTECA (22 dic 2026, Alberto: «subí un video y no se ve»).
import { describe, it, expect } from 'vitest'
import { esVideo, esImagenUrl } from './uploads'
import sql from '../../../../supabase/migrations/20270415680000_media_acepta_videos.sql?raw'

describe('archivos de la biblioteca', () => {
  it('reconoce videos e imágenes por la URL', () => {
    expect(esVideo('https://x.supabase.co/storage/v1/object/public/media/library/a.mp4')).toBe(true)
    expect(esVideo('data:video/mp4;base64,AAAA')).toBe(true)
    expect(esVideo('https://x/media/library/a.png')).toBe(false)
    expect(esImagenUrl('https://x/media/library/a.JPG')).toBe(true)
    expect(esImagenUrl('https://x/media/library/a.pdf')).toBe(false)
  })
  it('el bucket media acepta videos y hasta 50 MB', () => {
    expect(sql).toMatch(/video\/mp4/)
    expect(sql).toMatch(/video\/quicktime/)
    expect(sql).toMatch(/file_size_limit = 52428800/)
  })
})
