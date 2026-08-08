# **Computational Aesthetics: A Framework for Refined Algorithmic Composition**

### **1\. Foundations of Organic Simulation: The Physarum Logic**

To transcend the sterile, "digital" output that plagues early generative systems, we must transition from the deterministic act of "coding a shape" to the architectural act of "coding a behavior." This paradigm shift is best realized through the *Physarum polycephalum* (slime mold) model. By simulating the foraging logic of a biological agent rather than plotting static vectors, we enable emergent complexity where structures are discovered through simulation rather than dictated by script. This biological foundation allows the architect to bridge the gap between mathematical rigidity and the unpredictable elegance of the natural world.

**The Core Algorithm** We employ a refined synthesis of the Jeff Jones (2010) algorithm. The system operates on a population of agents (particles) navigating a shared "trail map." The simulation cycle is governed by four distinct phases:

* **Sensing (SD/SA):** Each agent samples the trail map at three locations: straight ahead, and at a **Sensor Angle (SA)** to the left and right, offset by a **Sensor Distance (SD)**.  
* **Rotation (RA):** The agent compares intensity values at these three sensors. If the strongest signal is detected laterally, the agent rotates by a **Rotation Angle (RA)** toward that signal. If the central sensor is the lowest, the agent makes a random binary choice between left and right.  
* **Movement (MD):** Following the rotation phase, the agent steps forward by a **Move Distance (MD)**.  
* **Deposit and Decay:** The agent adds a value to the trail map at its updated coordinate. Subsequently, the entire map is diffused—typically via a 3x3 box blur—and multiplied by a **decay factor** (\\gamma) to maintain system stability. While the source identifies \\gamma \= 0.75 as a stable baseline, aesthetic variations typically range between 0.80 and 0.98.

**Behavioral Determinants** Strategic manipulation of these core parameters allows the architect to curate specific "species" of network behavior:

| Preset Class | Primary Parameter Focus | Aesthetic Impact on the Canvas |
| :---- | :---- | :---- |
| **Branching Networks** | Balanced SD (9.0), SA (22.5°) | Interconnected transport webs; high organic connectivity. |
| **Honeycomb Lattices** | High SD (15.0), High Decay (0.95+) | Space-filling, geometric cellular structures resembling lattices. |
| **Spotted Arrays** | Low SD (5.0), 45° SA/RA | Stable, isolated "bubbles" or point-based clusters; replicates via division. |
| **Fingerprint Ribbons** | Low SD (2.0-4.0), High SA (80°) | Dense, undulating textures mimicking biological ridges and dermal patterns. |

**The "So What?" Layer** The aesthetic power of the simulation lies in the calibration of decay factors against sensor distance. When decay is tuned within the stable 0.75 to 0.90 range, the system evolves from "basic computation" into **speculative biology**. Values below 0.80 often cause trails to fade too quickly for network formation, while values above 0.99 lead to saturation and chaos. Proper calibration mitigates the "grid-like" feel of the 2D array, allowing agents to negotiate with their environment in a feedback loop that appears fundamentally alive.

The logic of these individual agents, however, is merely the substrate; true complexity requires dynamic, location-aware parameterization.

### **2\. Dynamic Parameterization: The "36 Points" Methodology**

A professional generative composition must reject uniform behavior. In biological systems, organisms adapt movement based on local density. We implement the "36 Points" methodology, pioneered by Sage Jenson, which dictates that agent behavior is a non-uniform function of the environment (the trail map value x) at the agent’s specific coordinate.

**Formulaic Influence** Instead of static constants, we update sensing and movement parameters dynamically. For every iteration, the trail value x (clamped between 0.0 and 1.0) drives the agent’s logic through a power-law distribution:

* **Sensor Distance:** p\_1 \+ p\_2 \\cdot x^{p\_3}  
* **Sensor Angle:** p\_4 \+ p\_5 \\cdot x^{p\_6}  
* **Rotation Angle:** p\_7 \+ p\_8 \\cdot x^{p\_9}  
* **Move Distance:** p\_{10} \+ p\_{11} \\cdot x^{p\_{12}}

**Extended Agent Attributes** To maximize simulation longevity and visual variety, the architect must integrate secondary environmental factors:

* **Rescaling Factor (p\_{15}):** A multiplier for the sensed x value, critical for maintaining sensitivity in low-density regions.  
* **Environmental Offsets (p\_{13}, p\_{14}):** We must distinguish between p\_{13}, an **absolute vertical offset** (independent of agent heading), and p\_{14}, a **relative offset** (sampling the trail map ahead of the agent).  
* **Progress and Respawning:** We utilize a "progress" attribute to trigger periodic respawning at random positions. This prevents agents from becoming trapped in high-density "traps," ensuring a continuous flow of new structural formation.

**The "So What?" Layer** Mapping parameters to a **power-law distribution** (x^p) rather than a linear scale introduces "mathematical tension." This creates a hierarchy of scales where common, small-scale details are punctuated by large-scale structural "anomalies." This shift from "Physarum simulation" to "Speculative Biology" is what elevates the work from a technical demo to a professional composition.

By mastering the micro-behavior of localized adaptation, we set the necessary friction for broader structural constraints.

### **3\. Structural Constraints: Overcoming Sterile Randomness**

Raw algorithmic noise often lacks "compositional intent." A framework for refined aesthetics must impose classical artistic principles—spatial hierarchy, focal points, and margins—to transform a chaotic simulation into a deliberate work of art.

**Hierarchical and Spatial Strategies** We must employ spatial density gradients to guide the viewer’s eye. Rather than a flat, uniform distribution of detail, we use coordinate remapping to establish rhythmic "weight."

| Distribution Type | Implementation Logic | Aesthetic Outcome |
| :---- | :---- | :---- |
| **Uniform Distribution** | Standard Random \[0.0, 1.0) | A flat field lacking a center of interest; visually "cheap." |
| **Constrained Distribution** | y \\leftarrow y^{1.5} | Concentrates detail in specific regions; creates intentional focal points. |

**Margin and Frame Treatment** The treatment of the canvas edge defines the work’s physical presence.

**Architectural Insight:** "Preserving a 5% blank margin (Asymmetric Border Allocation) reframes the generative output. This negative space signals the presence of a physical print or drawing, rather than a mere screenshot of an infinite digital field."

Furthermore, remapping coordinates or fading agent weights as they approach the border prevents the composition from being abruptly "cut off," preserving the internal integrity of the system.

**The "So What?" Layer** The architect often looks to the "Fidenza" model to overcome chaos. By utilizing **Collision Checking**, we ensure that thick, curved rectangles—rather than thin lines—maintain clean spacing. The "No Overlap" constraint transforms a chaotic process into the illusion of human craftsmanship; shapes appear "placed" with care, creating the necessary spatial tension for professional-grade art.

Structural integrity provides the "canvas" upon which advanced color strategies can be layered.

### **4\. Advanced Color Arrangement: Beyond the "Rainbow" Aesthetic**

Color is the most difficult hurdle in generative art. Relying on "random selection from a palette" results in a cluttered, amateurish "rainbow" look. Professional output requires moving beyond selection to *arrangement*.

**Chromatic Strategy Framework**

* **Clumping:** We group similar colors locally to build "critical mass." This allows small marks to contribute to a larger, coherent color shape, establishing focal points visible during the "Squint Test."  
* **Sorting/Sequences:** Defining a sorted sequence of hues and stepping through them probabilistically creates "bands" of color that feel organized and intentional.  
* **Inheritance:** In recursive systems (like subdivision), child elements inherit the parent's color with high probability, preserving large-scale color blocks while adding detail.

**The Physics of Color** We prioritize the **HSB** model over RGB. Beyond mirroring human thought, HSB allows for **constraining palettes** to monochromatic or complementary schemes by adjusting narrow angular ranges. To prevent the "muddy" gray tones of linear interpolation, we employ **Kubelka-Munk pigment mixing**, simulating the physical blending of paint to preserve saturation.

**Weighted and Probabilistic Distribution** The architect must enforce a strict color hierarchy using the 70/20/10 rule:

| Palette Component | Distribution Probability | Function in Composition |
| :---- | :---- | :---- |
| **Dominant** | 70% | Establishes the primary mood and background stability. |
| **Secondary** | 20% | Provides variety and supports the primary structure. |
| **Highlight** | 10% | Creates high-contrast points of interest; creates "pops" of Luxe-Derived surprise. |

**The "So What?" Layer** The **"Squint Test"** is our ultimate evaluator. By clumping colors into large-scale forms, we establish a visual hierarchy that remains visible when the eyes are narrowed. If the structure of the work dissolves into noise during a squint, the color arrangement has failed to achieve compositional strength.

### **5\. High-Fidelity Execution: Engineering and Performance**

A refined framework requires a robust technical architecture capable of handling the massive datasets required for high-fidelity "organic" textures.

**Rendering Architectures**

* **WebGL2 (Ping-Pong FBOs):** Necessary for iterative feedback. Because WebGL cannot read and write to the same texture simultaneously, a "ping-pong" system swaps buffers to update simulation state.  
* **WebGPU (Compute Shaders):** The superior choice for 10M+ particle systems. WebGPU allows for direct manipulation of structured raw byte buffers (GPUBuffer), bypassing the texture-mapping and read/write restrictions of WebGL.

**Performance and Optimization** To maximize fidelity, we must optimize the noise fields that drive our simulations. Using **analytical derivatives** for noise—rather than numerical central finite differences—eliminates high-frequency artifacts and reduces computational overhead by nearly **50%**. This efficiency allows for higher particle counts without sacrificing real-time performance.

**Determinism and Seeding** Professional generative art must be deterministic. A single seed must yield an identical result across all platforms.

1. **32-bit vs. 128-bit PRNGs:** We utilize **Mulberry32** for compact, 32-bit state generation where speed is paramount. For rigorous statistical randomness, we employ **SFC32** (Simple Fast Counter), which maintains a 128-bit state.  
2. **Hashing Seeds to Parameters:** We use a hash string (e.g., a transaction ID) to initialize independent, seeded variables that drive SD, SA, and RA settings.

**The "So What?" Layer** Execution at this level—including **Deterministic Video Export** (decoupling the render clock from the real-world clock) and **DPI-Aware Scaling**—is what transitions generative art from a browser tab to a physical gallery. Redrawing the canvas at 300\\text{ DPI} ensures that geometric logic remains sharp and professional in a physical medium.

### **6\. Summary of the Aesthetic Framework**

Refined algorithmic composition is the art of balancing mathematical complexity with engineered constraints. By transitioning from simple agent logic to dynamic "speculative biology," and by imposing structural and chromatic hierarchies, the architect ensures that quality is not a matter of chance, but a result of deliberate system design.

**Final Artist's Checklist**

* \[ \] **Compositional Tension:** Are there distinct focal points, or is density uniform?  
* \[ \] **Chromatic Hierarchy:** Does the 70/20/10 rule establish a dominant mood?  
* \[ \] **Biological Emergence:** Do the agents adapt to their environment via x^p scaling?  
* \[ \] **Structural Integrity:** Are there clear margins and collision-checked, chunky forms?  
* \[ \] **High-Fidelity Export:** Is the PRNG deterministic and the render optimized via analytical derivatives?

Through this framework, the developer transcends the role of "coder" to become an **architect of emergence**, designing the very laws of physics from which beauty arises.

