import numpy as np

from app.geo.scene import Sampler, _triangulate


def test_triangulate_l_shape_area():
    ring = np.array([[0, 0, 5], [10, 0, 5], [10, 4, 5], [4, 4, 5], [4, 10, 5], [0, 10, 5]], dtype=float)
    tri = _triangulate([ring]).reshape(-1, 3, 3)
    area = sum(0.5 * np.linalg.norm(np.cross(t[1] - t[0], t[2] - t[0])) for t in tri)
    assert abs(area - 64.0) < 1e-6


def test_triangulate_vertical_wall():
    ring = np.array([[0, 0, 0], [5, 0, 0], [5, 0, 3], [0, 0, 3]], dtype=float)
    assert len(_triangulate([ring])) == 6


def test_sampler_bilinear():
    h = np.array([[10.0, 12.0], [10.0, 12.0]])      # Zeile 0 = Norden
    s = Sampler(h, x0=0.0, y0=1.0, cell=1.0)
    assert abs(s(np.array([0.5]), np.array([0.5]))[0] - 11.0) < 1e-9
