"""Independent fictional inputs for packaged acceptance. Run in an empty scratch folder."""
from datetime import date
from openpyxl import Workbook
from docx import Document
from reportlab.pdfgen.canvas import Canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont

book = Workbook()
sheet = book.active
sheet.title = "报名"
sheet.append(["编号", "组别", "报名日", "金额", "备注"])
for i, amount in enumerate([120, 80, 150, 100], 1):
    sheet.append([f"{i:03}", "青组" if i % 2 else "蓝组", date(2026, 4, i), amount, None])
sheet["E5"] = "已核对"
lookup = book.create_sheet("联络")
for row in [["组别", "负责人"], ["青组", "小桥"], ["蓝组", "小雨"]]:
    lookup.append(row)
book.save("名单.xlsx")
doc = Document()
doc.add_heading("春日市集", 1)
paragraph = doc.add_paragraph("结论：")
paragraph.add_run("待").bold = True
paragraph.add_run("填写")
doc.add_paragraph("保留联络记录", "List Bullet")
doc.add_table(1, 1).cell(0, 0).text = "资料编号 A07"
doc.sections[0].header.paragraphs[0].text = "市集办公室"
doc.save("模板.docx")
pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
pdf = Canvas("制度.pdf")
for line in ["第一条 以报名日为准。", "第二条 每组金额超过二百元须复核。"]:
    pdf.setFont("STSong-Light", 18)
    pdf.drawString(45, 730, line)
    pdf.showPage()
pdf.save()
