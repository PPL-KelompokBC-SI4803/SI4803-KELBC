import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
import copy

EXCEL_PATH = 'Product Backlog.xlsx'
FONT_ARIAL = 'Arial'
ALIGN_CENTER = 'center'

wb = openpyxl.load_workbook(EXCEL_PATH)

thin_border = Border(
    left=Side(style='thin'),
    right=Side(style='thin'),
    top=Side(style='thin'),
    bottom=Side(style='thin')
)

center_align = Alignment(horizontal=ALIGN_CENTER, vertical=ALIGN_CENTER)

# ==========================================
# 1. UPDATE SHEET 'B-C'
# ==========================================
ws_bc = wb['B-C']

# Header styling (Row 18, Col 8)
ref_header = ws_bc.cell(18, 7)
h_cell = ws_bc.cell(18, 8)
h_cell.value = "Jira Key"
h_cell.font = copy.copy(ref_header.font)
h_cell.fill = copy.copy(ref_header.fill)
h_cell.alignment = center_align
h_cell.border = thin_border

# Column width for Col 8
ws_bc.column_dimensions['H'].width = 15

# Data rows (Row 19 to 36 -> PBI 1 to 18 -> PPLBC-1 to PPLBC-18)
for i in range(1, 19):
    r = 18 + i
    cell = ws_bc.cell(r, 8)
    cell.value = f"PPLBC-{i}"
    cell.font = Font(name=FONT_ARIAL, size=10, bold=True)
    cell.alignment = center_align
    cell.border = thin_border

print("[OK] Sheet 'B-C' updated with sequential codes PPLBC-1 s.d PPLBC-18.")

# ==========================================
# 2. UPDATE SHEET 'Sprint 1'
# ==========================================
ws_s1 = wb['Sprint 1']

# Mapping in Sprint 1:
# Row 12: S1-01 -> PBI 1  -> PPLBC-1
# Row 13: S1-02 -> PBI 2  -> PPLBC-2
# Row 14: S1-03 -> PBI 11 -> PPLBC-11
# Row 15: S1-04 -> PBI 12 -> PPLBC-12
# Row 16: S1-05 -> PBI 3  -> PPLBC-3
# Row 17: S1-06 -> PBI 5  -> PPLBC-5
# Row 18: S1-07 -> PBI 7  -> PPLBC-7

sprint_mapping = {
    12: "PPLBC-1",   # PBI 1 (Galih)
    13: "PPLBC-2",   # PBI 2 (Hanafi)
    14: "PPLBC-11",  # PBI 11 (Ardian)
    15: "PPLBC-12",  # PBI 12 (Maulana)
    16: "PPLBC-3",   # PBI 3 (Aron)
    17: "PPLBC-5",   # PBI 5 (Dania)
    18: "PPLBC-7"    # PBI 7 (Zafir)
}

for row_idx, code in sprint_mapping.items():
    cell = ws_s1.cell(row_idx, 4)
    cell.value = code
    cell.alignment = center_align
    cell.font = Font(name=FONT_ARIAL, size=10, bold=True)

print("[OK] Sheet 'Sprint 1' updated to match PPLBC-1, 2, 11, 12, 3, 5, 7.")

# Save updated workbook
wb.save(EXCEL_PATH)
print(f"[SUCCESS] {EXCEL_PATH} saved successfully!")
