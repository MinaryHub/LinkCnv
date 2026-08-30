import pytest
from pydantic import ValidationError

from linkcnv.config import Profile, list_profiles, load_profile
from linkcnv.config.loader import profiles_dir


def test_all_templates_valid():
    files = list_profiles()
    assert len(files) >= 4
    for f in files:
        assert "error" not in f, f


def test_unknown_driver_rejected():
    with pytest.raises(ValidationError):
        Profile.model_validate({"sensors": [{"name": "x", "driver": "nope", "di": 1}]})


def test_duplicate_names_rejected():
    with pytest.raises(ValidationError):
        Profile.model_validate({"sensors": [{"name": "x", "driver": "sim", "di": 1},
                                            {"name": "x", "driver": "sim", "di": 2}]})


def test_roundtrip(tmp_path):
    from linkcnv.config import save_profile
    p = load_profile(profiles_dir() / "belt_1motor_gpio_rtu.yaml")
    f = save_profile(p, tmp_path / "p.yaml")
    q = load_profile(f)
    assert q == p
    assert q.motors[0].regs["cmd"] == 6
