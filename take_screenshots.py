import os
import time
from playwright.sync_api import sync_playwright

BASE_URL = "http://localhost:3000"

pages = {
    "home": "/",
    "login": "/login",
    "register": "/register",
    "explorer": "/explorer",
    "books": "/books",
    "upload": "/upload",
    "profile": "/profile",
    "cart": "/cart",
    "contact": "/contact",
    "ai": "/ai",
    "seller_onboard": "/seller/onboard",
    "seller_dashboard": "/seller/dashboard",
    "purchases": "/purchases"
}

os.makedirs("ss", exist_ok=True)
screenshots = []

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    
    for name, path in pages.items():
        print(f"Screenshotting {name}...")
        url = f"{BASE_URL}{path}"
        try:
            # For React apps, sometimes networkidle hangs if there's long polling, so we'll use a timeout and catch
            page.goto(url, wait_until="networkidle", timeout=15000)
        except Exception:
            print(f"Network didn't completely idle for {name}, proceeding to screenshot...")
            pass
            
        time.sleep(2) # Wait for animations and initial rendering
        try:
            page.add_style_tag(content="body::-webkit-scrollbar { display: none; }")
            ss_path = f"ss/{name}.png"
            page.screenshot(path=ss_path, full_page=True)
            screenshots.append((name, ss_path))
        except Exception as e:
            print(f"Failed to screenshot {name}: {e}")
            
    browser.close()

readme_content = "# Notes Marketplace Screenshots\n\nThis document contains screenshots of the main pages of the Notes Marketplace web application.\n\n"

for name, path in screenshots:
    title = name.replace('_', ' ').title()
    readme_content += f"## {title} Page\n"
    readme_content += f"![{title} Screenshot]({path})\n\n"
    
with open("README.md", "w", encoding="utf-8") as f:
    f.write(readme_content)

print("Screenshots taken and README.md generated.")
