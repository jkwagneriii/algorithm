# **Generative Algorithms & Organic Mimicry: A Simulation Primer**

Welcome, students. Today, we step beyond the world of static pixels and into the realm of **Digital Morphogenesis**—the study of how complex forms and patterns emerge through computational models. In this primer, we will explore "Speculative Biology," an artistic practice where we use mathematical families to mimic the growth and behavior of natural systems.

Our goal is to move beyond the flat, sterile look of "cheap default noise" and instead create structured, rhythmic, and high-fidelity simulations that feel truly alive. As you develop your eye, remember that we aren't just coding; we are looking for the "ghost in the machine"—that point where the math disappears and an organic texture takes its place. We begin our journey by looking at the invisible forces that guide movement in a digital environment: the Flow Field.

### **2\. Flow Fields: The Foundation of Organic Curves**

A **Flow Field** is essentially a map of intentions. We partition a 2D space into a grid where each cell stores a floating-point angle, creating a vector field that directs particles along smooth, organic paths. To achieve a professional aesthetic, I recommend setting your grid resolution (R) to approximately **1.0%** of your canvas width.

#### **Critical Parameters & Aesthetic Impact**

To master the flow field, you must understand how these variables dictate the "character" of your curves. Note the "Ideal Benchmarks" derived from professional practice:

| Parameter | Definition | Ideal Benchmark | Aesthetic "So What?" |
| :---- | :---- | :---- | :---- |
| **Step Length (\\delta)** | The distance a particle moves in one jump. | **0.1% – 0.5%** of width | **Rough vs. Smooth:** Small steps create ultra-smooth curves; large steps (\>2.0%) cause jagged, sharp angles. |
| **Grid Resolution (R)** | The size of the individual vector cells. | **1.0%** of width | **Detail vs. Sweep:** Low resolution captures fine-grained, "crunchy" details; high resolution results in broad, sweeping flows. |
| **Integration Steps (N)** | The total number of steps a particle takes. | **200 – 2000** for ribbons | **Fur vs. Ribbon:** Short paths (10–50 steps) resemble short brushstrokes or fur; long paths create fluid, continuous ribbons. |

**The Logic of Movement: Euler Integration** To move a particle from its current position p\_t to its next position p\_{t+1}, we look up the angle (\\theta) at its current coordinates and apply the following: x\_{t+1} \= x\_t \+ \\delta \\cos(\\theta) y\_{t+1} \= y\_t \+ \\delta \\sin(\\theta)

#### **Continuous vs. Non-Continuous Distortions**

* **Continuous (Smooth):** Transitions between neighboring vectors are seamless (e.g., Perlin or Simplex noise). Use this for organic, liquid, or biological textures where lines should never cross.  
* **Non-Continuous (Rounded/Rocky):** Vectors are rounded to specific increments (like \\pi/10). Choose this to create "sculpted" or rocky forms that feel more crystalline or architectural.

*From the passive drifting of flow fields, we move to a more "intelligent" form of movement: the agent-based simulation of slime mold.*

### **3\. Physarum: Agent-Based Slime Mold Simulations**

Based on the **Jeff Jones model**, this algorithm mimics the foraging behavior of the *Physarum polycephalum* slime mold. It is a hallmark of speculative biology, where individual "agents" interact with a shared environment by leaving and following chemical trails.

#### **The Physarum Sensing Cycle**

1. **Sensing:** The agent "looks" at three locations (Left, Right, and Straight Ahead) at a specific **Sensor Distance**.  
2. **Rotation/Movement:** If the trail intensity is stronger to the side, the agent rotates by a **Rotation Angle**. It then moves forward by a set **Move Distance**.  
3. **Deposit:** The agent adds a value to the "Trail Map" (a 2D grid) at its new position.  
4. **Diffusion/Decay:** The entire trail map is blurred (diffusion) and then multiplied by a **Decay Factor**.

**Parameter Spotlight**

* **Sensor Distance (SD):** How far ahead the agent "smells" for food.  
* **Sensor Angle (SA):** The peripheral vision of the agent.  
* **Rotation Angle (RA):** How sharply the agent can turn toward a detected trail.  
* **Decay Factor (\\gamma):** To maintain stable structures, this must be between **0.90 – 0.96**. Values below 0.80 cause trails to fade too quickly to form networks.

**The "36 Points" Variation:** Artist Sage Jenson introduced a profound evolution where these parameters are dynamic based on the trail map value (x) at the particle's position. This uses a power-law formula for each parameter (p): p \= p\_1 \+ p\_2 \\cdot x^{p\_3} By letting the local environment dictate the agent's behavior, the simulation produces lifelike branching networks or spotted arrays.

*While Physarum focuses on the "ghost" of the individual agent, Reaction-Diffusion shifts our focus to the chemical field itself, where patterns emerge from the tension of two competing substances.*

### **4\. Reaction-Diffusion: Simulating Biological Patterns**

**Reaction-Diffusion** uses the **Gray-Scott system** to simulate two virtual chemicals (u and v) reacting and diffusing.

#### **Pattern Classes**

By adjusting the **Feed (F)** and **Kill (k)** rates, we can mimic a variety of natural surfaces:

| Pattern Class | Feed (F) Range | Kill (k) Range | Biological Mimicry |
| :---- | :---- | :---- | :---- |
| **Spots / Solitons** | 0.030 \- 0.035 | 0.060 \- 0.062 | Stable isolated bubbles or "leopard spots." |
| **Mazes / Stripes** | 0.029 \- 0.032 | 0.057 \- 0.059 | Labyrinthine brain-coral or fingerprints. |
| **Wandering Waves** | 0.012 \- 0.025 | 0.050 | Unstable, colliding, self-annihilating waves. |

#### **Calculating Diffusion**

To simulate chemical spread, we use a **discrete Laplacian convolution stencil** to check neighboring cell values:

\[ 0.05, 0.20, 0.05 \]

\[ 0.20, \-1.00, 0.20 \]

\[ 0.05, 0.20, 0.05 \]

*We now transition from grid-based chemical reactions to the physical tension of Differential Growth, where lines buckle and fold under the pressure of their own expansion.*

### **5\. Differential Growth: The Geometry of Buckling and Wrinkling**

This algorithm mimics the expansion of organic tissue—like lettuce leaves or brain folds—by managing a chain of vertices.

* **Repulsion:** Nodes push away from all nearby nodes. **Primary benefit:** Creating the necessary space for growth and preventing overlaps.  
* **Cohesion:** Nodes pull toward their immediate neighbors in the chain. **Primary benefit:** Maintaining the structural integrity of the line.  
* **Alignment:** Nodes try to form a straight line with their neighbors. **Primary benefit:** Smoothing out jagged, non-organic edges.

**Note:** To achieve high-fidelity results, you must perform a **Laplacian smoothing pass** over the updated coordinates at the end of each iteration. This resolves local oscillations and ensures "fluid" growth.

**Aesthetic Control: The Ratio** The critical control is the ratio of **Repulsion Radius (D\_r)** to **Max Edge Length (L\_{max})**:

* **1.5 to 2.0:** Produces tight, "coral-like" folds.  
* **3.0 and higher:** Creates wider, "brain-like" undulations.

### **6\. Voronoi and Delaunay: Cellular Mosaics and Structural Meshes**

Voronoi diagrams partition space into cells based on proximity to "seed points." These are the foundations for crystalline textures and cellular structures.

#### **Lloyd Relaxation: From Chaos to Order**

To transform "organic irregularity" into a uniform lattice (the "Uniform Hexagonal Lattice" effect), follow this sequence:

1. Compute the Voronoi cells for a set of random seeds.  
2. Calculate the **centroid** (geometric center) of each cell.  
3. Move the seeds to those centroids and repeat.

**Technical Note:** For real-time rendering of millions of cells, use the **Jump Flooding Algorithm (JFA)**, which approximates the distance transform on the GPU.

### **7\. The Art of the Palette: Strategic Color Arrangement**

Successful color is about **arrangement**, not just selection. Avoid purely random colors; they lack intentionality.

#### **Higher-Level Strategies**

* **Gradients:** Shift hues based on spatial position. **Pro-Tip:** Use these to ground your work in a sense of landscape or depth.  
* **Clumping:** Group similar colors in local pockets. **Pro-Tip:** This builds stronger, more potent visual shapes within chaotic fields.  
* **Sorting/Sequences:** Sort generated colors by hue before assignment. **Pro-Tip:** This creates clean, smooth color bands.  
* **Inheritance:** Children shapes inherit parent colors. **Pro-Tip:** This produces cohesive chunks of color with subtle internal variation.

**Weighted Distributions:** Use the **70/20/10 rule** to mirror classical painting: choose a dominant color 70% of the time, a secondary 20% of the time, and a high-contrast highlight only 10% of the time.

#### **HSB vs. RGB**

Always choose **HSB (Hue, Saturation, Brightness)**. Standard RGB interpolation often produces **"muddy gray tones"** in the transitions. HSB allows you to preserve saturation and define constructive mathematical relationships between hues.

### **8\. Determinism and the High-Fidelity Finish**

For platforms like fxhash or Art Blocks, your code must be **deterministic**: a single seed must always produce the exact same image.

* **PRNG Architectures:** Native `Math.random()` cannot be seeded. Use **Mulberry32** (for speed) or **SFC32** (for a robust 128-bit state).  
* **Custom Seeders:** Use a hashing function (like `cyrb128`) to turn a transaction string into independent seeded variables for your parameters.

#### **Checklist for Final Polish**

* \[ \] **Grain/Texturing Shaders:** Apply a subtle noise layer to remove digital sharpness and blend lines.  
* \[ \] **Margin Treatment:** Leave a 5% blank margin to give the work a "print" presence.  
* \[ \] **High-Resolution Export:** Use a redrawing method to scale the canvas for high-DPI prints.  
* \[ \] **SVG Export:** Essential for pen plotters; generate paths directly from mathematical coordinates.

### **9\. Conclusion: Finding Your Algorithmic Voice**

Aspiring artists, remember: generative art is the delicate balance of mathematical accuracy and aesthetic determinism. As you experiment, move beyond uniform probability. Use **Gaussian** or **Pareto** distributions to create rhythm—natural systems where small events are the norm, but giant anomalies are rare.

These algorithms are not merely scripts; they are your eyes into the natural world. Listen to what the math is telling you, but never be afraid to bend the rules. Go forth and find the ghost in your machine.

