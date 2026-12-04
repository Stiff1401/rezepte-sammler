from app import urls


def test_instagram_keys():
    for u in [
        "https://www.instagram.com/reel/DghLQcCtwWr/?igsh=abc",
        "https://instagram.com/reels/DghLQcCtwWr",
        "https://www.instagram.com/kitan.de/reel/DghLQcCtwWr/",
        "https://www.instagram.com/p/DghLQcCtwWr/",
    ]:
        assert urls.quick_key(u) == "instagram:DghLQcCtwWr", u
    assert urls.platform_of("https://www.instagram.com/reel/x") == "instagram"


def test_facebook_keys():
    assert urls.quick_key("https://www.facebook.com/reel/1916881339720726?mibextid=x") == "facebook:1916881339720726"
    assert urls.quick_key("https://m.facebook.com/watch/?v=123") == "facebook:123"
    assert urls.quick_key("https://www.facebook.com/simpledessert/videos/987654/") == "facebook:987654"
    assert urls.quick_key("https://fb.watch/abcDEF/") is None
    assert urls.quick_key("https://www.facebook.com/share/r/1AbCd/") is None
    assert urls.platform_of("https://fb.watch/abc") == "facebook"


def test_key_from_info_resolves_short_links():
    info = {"webpage_url": "https://www.facebook.com/reel/555", "id": "555", "extractor_key": "Facebook"}
    assert urls.key_from_info("https://fb.watch/x", info) == "facebook:555"
    assert urls.key_from_info("https://example.com/v", {"id": "9", "extractor_key": "Generic"}) == "generic:9"


def test_extract_first_url_from_shared_text():
    text = "Schau mal dieses Reel an! https://www.instagram.com/reel/ABC/?igsh=1, lecker"
    assert urls.extract_first_url(text) == "https://www.instagram.com/reel/ABC/?igsh=1"
    assert urls.extract_first_url("kein link") is None
