"""Preview the same prompt used for a paid review, without placing an order."""

import argparse
import json
from pathlib import Path


def prompt(data):
    if (not isinstance(data, dict) or set(data) != {"change_pct", "over_budget"}
            or type(data["change_pct"]) is not int or not -100 <= data["change_pct"] <= 999900
            or type(data["over_budget"]) is not bool):
        raise ValueError("Expected only integer change_pct and boolean over_budget")
    return (
        "Write an English payroll review in 75 words. State the rounded change vs prior period "
        "and whether the budget cap is exceeded. Give two payroll checks and one question for "
        "the operator. Do not invent reasons, amounts or people. Data " + json.dumps(data)
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("summary")
    args = parser.parse_args()
    print(prompt(json.loads(Path(args.summary).read_text(encoding="utf8"))))
    print("Preview only. No order placed.")


if __name__ == "__main__":
    main()
