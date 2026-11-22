from fastapi.testclient import TestClient

from app.desk import Desk
from app.main import create_app


def test_the_built_website_is_served_next_to_the_api(tmp_path, monkeypatch):
    (tmp_path / 'index.html').write_text('<h1>GharSaathi</h1>')
    (tmp_path / 'assets').mkdir()
    (tmp_path / 'assets' / 'app.js').write_text('console.log(1)')
    monkeypatch.setenv('GHARSAATHI_STATIC_DIR', str(tmp_path))
    client = TestClient(create_app(Desk(':memory:')))
    assert client.get('/').text == '<h1>GharSaathi</h1>'
    assert client.get('/assets/app.js').text == 'console.log(1)'
    assert client.get('/api/health').json() == {'status': 'ok'}
    assert client.get('/api/nope').status_code == 404
    assert client.get('/../backend/.env').status_code == 404
