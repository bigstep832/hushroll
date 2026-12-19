import argparse, json, os, re, sqlite3
from pathlib import Path

def prompt(data):
    if set(data) != {'change_pct','over_budget'} or type(data['change_pct']) != int or not -100 <= data['change_pct'] <= 999900 or type(data['over_budget']) != bool:
        raise ValueError('Expected only integer change_pct and boolean over_budget')
    return ('Write an English payroll review in 75 words. State the rounded change vs prior period and whether the budget cap is exceeded. Give two payroll checks and one question for the operator. Do not invent reasons, amounts or people. Data ' + json.dumps(data))

def claim(db, tx):
    if not re.fullmatch('[0-9a-fA-F]{64}',tx):
        raise ValueError('Invalid transaction ID format')
    with db:
        db.execute('CREATE TABLE IF NOT EXISTS claims(tx TEXT PRIMARY KEY, state TEXT)')
        db.execute('INSERT INTO claims VALUES (?,?)',(tx.lower(),'reserved'))

def main():
    p=argparse.ArgumentParser()
    p.add_argument('summary')
    p.add_argument('--verified-tx')
    args=p.parse_args()
    text=prompt(json.loads(Path(args.summary).read_text(encoding='utf8')))
    print(text)
    if not args.verified_tx:
        print('Preview only. No order placed.')
        return
    import overpay
    client=overpay.Client(base_url='https://overpay.com',token=os.environ['OVERPAY_TOKEN'])
    if input('Operator only. Confirmed receipt of 0.001 TAZ in separate service wallet for this order? Type YES to spend API credits: ')!='YES':
        return
    db=sqlite3.connect(Path(__file__).with_name('claims.db'))
    claim(db,args.verified_tx)
    paid=client.place_and_pay(listing_id='7d695e95-6c9c-5a26-a685-57fec7f8bfad',buyer_note={'model':'openai/gpt-5-mini','prompt':text})
    print('Order',paid.order_id,flush=True)
    with db:
        db.execute('UPDATE claims SET state=? WHERE tx=?',('order '+str(paid.order_id),args.verified_tx.lower()))
    result=json.loads(client.wait(paid.order_id).wait().order['delivered_content'])
    if result.get('error') or not result.get('description'):
        raise RuntimeError('Check order in Overpay')
    print(result['description'])
    print('Reported charge (cents)',result.get('charged_cents','unknown'))
if __name__=='__main__':
    main()
