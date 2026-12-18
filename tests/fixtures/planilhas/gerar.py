"""Gera as planilhas de teste da importação do Plano de projetos (0152).

Uso (precisa de openpyxl e do LibreOffice): python3 tests/fixtures/planilhas/gerar.py
- openpyxl-plano.xlsx: título antes do cabeçalho, datas com formato de data, número, aba oculta e fórmula sem valor guardado.
- libreoffice-plano.xlsx: a mesma planilha salva pelo LibreOffice (textos compartilhados e fórmula já calculada).
- plano-1904.xlsx: datas no sistema de 1904 (Excel antigo do Mac).
Os arquivos ficam no repositório; este script só documenta e refaz.
"""
import datetime
import os
import shutil
import subprocess
import tempfile

import openpyxl
from openpyxl.utils.datetime import CALENDAR_MAC_1904

HERE = os.path.dirname(os.path.abspath(__file__))


def plano(path, epoch=None):
    wb = openpyxl.Workbook()
    if epoch is not None:
        wb.epoch = epoch
    ws = wb.active
    ws.title = "Plano 2027"
    ws["A1"] = "Plano de projetos Groscove"
    ws.append([])
    ws.append(["Nº", "Projeto", "Prioridade", "Nota", "Responsável", "Prazo", "Valor (R$)", "Situação"])
    ws.append([1, "Ação & Reação <Fase 1>", "Urgente", 4.17, "Ana Souza", datetime.date(2027, 3, 31), 15000.5, "Em andamento"])
    ws.append([2, "Linha com\nquebra", "Alta", 3, "bia@groscove.test", datetime.date(2027, 12, 1), "R$ 2.500,00", "Pausado"])
    ws.append([None, "Sem número", "estrutural", None, None, None, None, None])
    ws.append([None, "Total", None, None, None, None, "=SUM(G4:G5)", None])
    for row in (4, 5):
        ws.cell(row=row, column=6).number_format = "DD/MM/YYYY"
    hidden = wb.create_sheet("Rascunho")
    hidden["A1"] = "não usar"
    hidden.sheet_state = "hidden"
    wb.save(path)


def main():
    plano(os.path.join(HERE, "openpyxl-plano.xlsx"))
    plano(os.path.join(HERE, "plano-1904.xlsx"), epoch=CALENDAR_MAC_1904)
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, "libreoffice-plano.xlsx")
        shutil.copy(os.path.join(HERE, "openpyxl-plano.xlsx"), src)
        out = os.path.join(tmp, "out")
        subprocess.run(["soffice", "--headless", "--convert-to", "xlsx:Calc MS Excel 2007 XML", "--outdir", out, src], check=True, capture_output=True)
        shutil.copy(os.path.join(out, "libreoffice-plano.xlsx"), os.path.join(HERE, "libreoffice-plano.xlsx"))


if __name__ == "__main__":
    main()
