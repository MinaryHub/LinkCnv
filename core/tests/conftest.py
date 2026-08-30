import os

import pytest

os.environ["LINKCNV_DATA"] = os.path.join(os.path.dirname(__file__), ".data")


@pytest.fixture
def sim_profile():
    from linkcnv.config import load_profile
    from linkcnv.config.loader import profiles_dir
    p = load_profile(profiles_dir() / "belt_1motor_sim.yaml")
    p.control_period_ms = 5
    return p
