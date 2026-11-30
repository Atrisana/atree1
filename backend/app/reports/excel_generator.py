"""OpenPyXL Multi-Worksheet Formatted Excel Generator for AF Intelligence."""
from __future__ import annotations

from typing import Any, Dict, List


def build_excel_report(
    output_path: str,
    title: str,
    summary: str,
    indicators: Dict[str, Any],
    market_rows: List[Dict[str, Any]],
) -> str:
    import openpyxl  # type: ignore
    from openpyxl.styles import Font, PatternFill  # type: ignore

    wb = openpyxl.Workbook()
    ws_sum = wb.active
    ws_sum.title = "Executive Summary"
    ws_sum.freeze_panes = "A3"
    ws_sum["A1"] = f"AF INTELLIGENCE — {title}"
    ws_sum["A1"].font = Font(bold=True, size=14)
    ws_sum["A3"] = "Executive Summary"
    ws_sum["B3"] = summary

    ws_mkt = wb.create_sheet("Market Data")
    ws_mkt.freeze_panes = "A2"
    headers = ["Instrument Key", "Last Price", "Change %", "Volume", "Status"]
    ws_mkt.append(headers)
    header_fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
    for cell in ws_mkt[1]:
        cell.font = Font(bold=True, color="F8FAFC")
        cell.fill = header_fill

    for row in market_rows:
        ws_mkt.append([
            row.get("instrument_key", ""),
            row.get("last_price"),
            row.get("change_pct"),
            row.get("volume"),
            row.get("data_status", "UNAVAILABLE"),
        ])

    ws_ind = wb.create_sheet("Technical Indicators")
    ws_ind.freeze_panes = "A2"
    ws_ind.append(["Indicator", "Value"])
    for k, v in indicators.items():
        ws_ind.append([k, str(v) if v is not None else "Data unavailable"])

    wb.save(output_path)
    return output_path
