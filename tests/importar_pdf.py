"""Run with: python tests/importar_pdf.py (requires Playwright + Chromium)."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def cargar(page, archivo):
    page.evaluate('ImportarPDF.abrir()')
    page.locator('#pdf-archivo').set_input_files(str(archivo))
    page.wait_for_function("!document.querySelector('#pdf-confirmar').disabled", timeout=60000)


with sync_playwright() as p, TemporaryDirectory() as tmp:
    browser = p.chromium.launch()
    page = browser.new_page()
    errores = []
    page.on('pageerror', lambda e: errores.append(str(e)))
    page.goto((ROOT / 'index.html').as_uri())
    page.wait_for_load_state('networkidle')
    cargar(page, ROOT / 'FACTURA HCL KEYMAR INVESTMENT GROUP.pdf')
    assert page.locator('#pdf-filas tr').count() == 12
    assert page.locator('#pdf-numero').input_value() == 'B0100000017'
    assert page.locator('#pdf-cliente').input_value() == 'KEYMAR INVESTMENT GROUP'
    assert page.locator('#pdf-perfil').input_value() == 'herrera'
    assert page.locator('#pdf-fecha').input_value() == '2026-09-17'
    page.locator('#pdf-confirmar').click()
    assert page.locator('.pdf-importar').is_visible()  # Tax review is required.
    page.get_by_role('button', name='Todo exento', exact=True).click()
    assert all(s.input_value() == 'exento' for s in page.locator('#pdf-filas select').all())
    assert '355,598.14' in page.locator('#pdf-total').text_content()
    page.get_by_role('button', name='Todo gravado', exact=True).click()
    assert all(s.input_value() == 'gravado' for s in page.locator('#pdf-filas select').all())
    assert '419,605.81' in page.locator('#pdf-total').text_content()
    page.locator('#pdf-confirmar').click()
    page.wait_for_function("document.querySelector('#doc-numero').textContent === 'B0100000017'")
    assert page.evaluate('cot.items.length') == 12
    page.evaluate('guardarManual()')
    page.wait_for_function('TabManager.tabs.find(t => t.id === TabManager.activeId).dbId !== null')
    assert page.evaluate('(async () => (await CotDB.listar()).length)()') == 1

    for perfil in ['juanytours', 'laps', 'herrera']:
        page.evaluate('''async perfil => {
          await TabManager.nuevaTab({perfil,numero:'COT-987',tipoDoc:'FACTURA',
            fecha:'2026-10-24',cliente:'Cliente Prueba',tasaOficial:60,tasaFija:60,
            items:[{id:1,type:'item',desc:'Servicio de transporte',cantidad:3,monto:1250.5,tipo:'exento',unidad:'VIAJE'},
                   {id:2,type:'item',desc:'Segundo servicio',cantidad:2,monto:450,tipo:'gravado',unidad:'UD'}]});
          prepararImpresion();
        }''', perfil)
        archivo = Path(tmp) / (perfil + '.pdf')
        page.emulate_media(media='print')
        page.pdf(path=str(archivo), format='A4', print_background=True)
        page.emulate_media(media='screen')
        cargar(page, archivo)
        assert page.locator('#pdf-filas tr').count() == 2
        assert page.locator('#pdf-cliente').input_value() == 'Cliente Prueba'
        assert page.locator('#pdf-numero').input_value() == 'COT-987'
        assert page.locator('#pdf-perfil').input_value() == perfil
        fila = page.locator('#pdf-filas tr').first
        assert fila.locator('textarea').input_value() == 'Servicio de transporte'
        assert float(fila.locator('input').nth(1).input_value()) == 1250.5
        if perfil != 'herrera':
            assert fila.locator('input').first.input_value() == '3'
        page.locator('.pdf-importar button[value=cancel]').click()

    # Reading errors must not create documents or leave a previous import enabled.
    page.evaluate('ImportarPDF.abrir()')
    page.locator('#pdf-archivo').set_input_files({'name':'roto.pdf','mimeType':'application/pdf','buffer':b'broken'})
    page.wait_for_function("document.querySelector('#pdf-estado').textContent.includes('No se pudo leer')")
    assert page.locator('#pdf-confirmar').is_disabled()
    assert page.locator('#pdf-revision').is_hidden()
    page.locator('.pdf-importar button[value=cancel]').click()
    # Image-only PDFs have no text and require OCR.
    page.evaluate('ImportarPDF.abrir()')
    blank = browser.new_page()
    blank.set_content('<html><body></body></html>')
    empty = Path(tmp) / 'sin-texto.pdf'
    blank.pdf(path=str(empty))
    blank.close()
    page.locator('#pdf-archivo').set_input_files(str(empty))
    page.wait_for_function("document.querySelector('#pdf-estado').textContent.includes('OCR')")
    assert page.locator('#pdf-confirmar').is_disabled()
    assert not errores, errores
    browser.close()
    print('OK: PDF original, tres plantillas, revisión fiscal, guardado y errores; file:// sin servidor.')


