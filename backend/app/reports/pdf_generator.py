"""ReportLab Multi-Page Branded PDF Generator for AF Intelligence."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Dict, List


def build_pdf_report(output_path: str, title: str, category: str, summary: str, sections: List[Dict[str, str]]) -> str:
    from reportlab.lib.pagesizes import A4  # type: ignore
    from reportlab.lib import colors  # type: ignore
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer  # type: ignore
    from reportlab.lib.styles import getSampleStyleSheet  # type: ignore

    doc = SimpleDocTemplate(output_path, pagesize=A4)
    styles = getSampleStyleSheet()
    story = [
        Paragraph(f"<b>AF INTELLIGENCE</b> — {title}", styles["Title"]),
        Paragraph(f"Category: {category} | Generated: {datetime.now(timezone.utc).isoformat()}", styles["Normal"]),
        Spacer(1, 12),
        Paragraph("<b>Executive Summary</b>", styles["Heading2"]),
        Paragraph(summary, styles["BodyText"]),
        Spacer(1, 10),
    ]
    for sec in sections:
        story.append(Paragraph(f"<b>{sec['heading']}</b>", styles["Heading3"]))
        story.append(Paragraph(sec["body"], styles["BodyText"]))
        story.append(Spacer(1, 8))

    story.append(
        Paragraph(
            "<i>Disclaimer: Research intelligence only. Not investment advice.</i>",
            styles["Normal"],
        )
    )
    doc.build(story)
    return output_path
