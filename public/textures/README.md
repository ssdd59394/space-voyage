# Planet textures

Put images in the folder for their resolution. The app chooses a folder per device:
**8k** on strong desktops, **4k** on typical desktops and laptops, **2k** on phones and tablets.
If a file is missing, the app falls back to a smaller size of the same image, then to a texture it generates on the GPU.
Files are detected automatically, so there is no config to edit. The dev server reloads when you add one.

```
public/textures/2k/<name>.jpg   (2048 × 1024)
public/textures/4k/<name>.jpg   (4096 × 2048)
public/textures/8k/<name>.jpg   (8192 × 4096)
```
Accepted extensions are `.jpg`, `.png`, `.webp` and `.avif`. Every map is equirectangular with a 2:1 aspect ratio.

| name                | used for                                  | notes                                   |
|---------------------|-------------------------------------------|-----------------------------------------|
| `sun`               | Sun surface (blended with live shader)    | optional                                |
| `stars_milky_way`   | background panorama                       | replaces the procedural nebula          |
| `mercury`           | Mercury colour                            |                                         |
| `venus_atmosphere`  | Venus cloud deck colour                   |                                         |
| `earth_daymap`      | Earth colour                              |                                         |
| `earth_nightmap`    | Earth city lights                         |                                         |
| `earth_clouds`      | Earth clouds                              | greyscale; white = cloud                |
| `earth_normal`      | Earth terrain normal map                  | jpg/png, not .tif                       |
| `earth_specular`    | Earth ocean mask                          | white = water; jpg/png, not .tif        |
| `mars`              | Mars colour                               |                                         |
| `mars_normal`       | Mars normal map                           | optional                                |
| `jupiter`           | Jupiter colour                            |                                         |
| `saturn`            | Saturn colour                             |                                         |
| `saturn_ring_alpha` | Saturn rings, radial strip (inner → outer) | PNG **with alpha**                      |
| `uranus`            | Uranus colour                             |                                         |
| `neptune`           | Neptune colour                            |                                         |

These names match the Solar System Scope set (CC BY 4.0, https://www.solarsystemscope.com/textures/).
That set has 8K for most bodies, but only 2K for Uranus and Neptune. Its normal and specular maps are
`.tif` files, so convert them to `.jpg` or `.png` first. If you use the set, credit it.
