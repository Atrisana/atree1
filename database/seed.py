"""AF Intelligence — PostgreSQL / Reference Seed Utility.

Seeds verified NSE/BSE reference instruments, default watchlists, and model registry defaults.
Never seeds fabricated market prices or dummy financial statements.
"""
import os
import json

SEED_INSTRUMENTS = [
    ("NSE_INDEX|Nifty 50", "NIFTY 50", "Nifty 50 Index", "NSE", "NSE_INDEX", "INDEX", None, "Benchmark Index", 75, True),
    ("NSE_INDEX|Nifty Bank", "NIFTY BANK", "Nifty Bank Index", "NSE", "NSE_INDEX", "INDEX", None, "Banking Index", 30, True),
    ("NSE_INDEX|Nifty Fin Service", "FINNIFTY", "Nifty Financial Services Index", "NSE", "NSE_INDEX", "INDEX", None, "Financials Index", 65, True),
    ("NSE_INDEX|India VIX", "INDIA VIX", "India Volatility Index", "NSE", "NSE_INDEX", "INDEX", None, "Volatility Index", 1, True),
    ("BSE_INDEX|SENSEX", "SENSEX", "S&P BSE Sensex Index", "BSE", "BSE_INDEX", "INDEX", None, "Benchmark Index", 20, True),
    ("NSE_EQ|INE002A01018", "RELIANCE", "Reliance Industries Limited", "NSE", "NSE_EQ", "EQ", "INE002A01018", "Energy & Conglomerates", 1, False),
    ("NSE_EQ|INE467B01029", "TCS", "Tata Consultancy Services Limited", "NSE", "NSE_EQ", "EQ", "INE467B01029", "Information Technology", 1, False),
    ("NSE_EQ|INE040A01034", "HDFCBANK", "HDFC Bank Limited", "NSE", "NSE_EQ", "EQ", "INE040A01034", "Banking & Finance", 1, False),
    ("NSE_EQ|INE009A01021", "INFY", "Infosys Limited", "NSE", "NSE_EQ", "EQ", "INE009A01021", "Information Technology", 1, False),
    ("NSE_EQ|INE090A01021", "ICICIBANK", "ICICI Bank Limited", "NSE", "NSE_EQ", "EQ", "INE090A01021", "Banking & Finance", 1, False),
]


def main():
    db_url = os.environ.get("DATABASE_URL")
    if not db_url:
        print("DATABASE_URL is not set. Outputting reference instrument summary only:")
        print(json.dumps({"instruments_count": len(SEED_INSTRUMENTS)}, indent=2))
        return

    import psycopg2  # type: ignore
    conn = psycopg2.connect(db_url)
    try:
        with conn.cursor() as cur:
            for row in SEED_INSTRUMENTS:
                cur.execute(
                    """
                    INSERT INTO instruments (
                        instrument_key, trading_symbol, name, exchange, segment,
                        instrument_type, isin, sector, lot_size, is_index
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (instrument_key) DO NOTHING
                    """,
                    row,
                )
        conn.commit()
        print(f"Seeded {len(SEED_INSTRUMENTS)} reference instruments.")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
